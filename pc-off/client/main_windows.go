//go:build windows

package main

import (
	"errors"
	"fmt"

	"os"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unicode/utf8"
	"unsafe"
)

var u = syscall.NewLazyDLL("user32.dll")
var gd = syscall.NewLazyDLL("gdi32.dll")

func ui(name string, a ...uintptr) uintptr { v, _, _ := u.NewProc(name).Call(a...); return v }
func ptr(s string) *uint16 {
	v, _ := syscall.UTF16PtrFromString(strings.ReplaceAll(s, "\x00", ""))
	return v
}

// Keep synchronous Win32 input strings live across the syscall. All ws calls
// are made by the locked UI thread; network workers only post numeric messages.
var strRing [128]*uint16
var strCursor uint

func ws(s string) uintptr {
	p := ptr(s)
	strRing[strCursor%uint(len(strRing))] = p
	strCursor++
	return uintptr(unsafe.Pointer(p))
}
func up(v int) uintptr { return uintptr(int64(v)) }

type wc struct {
	Style                      uint32
	Proc                       uintptr
	CE, WE                     int32
	Instance, Icon, Cursor, Bg uintptr
	Menu, Name                 *uint16
}
type msg struct {
	Wnd     uintptr
	Message uint32
	W, L    uintptr
	Time    uint32
	X, Y    int32
	Private uint32
}

var w, inst, font uintptr
var dpi = 96
var fields = map[int]uintptr{}
var p profile
var connected, authFailed, busyPost, busyGet bool
var backoff = 15 * time.Second
var version uint64
var next time.Time
var focusAt time.Time
var tclient = safeClient()
var netText = "서버 연결 대기"
var note = ""
var out = make(chan reply, 16)

type reply struct {
	Version uint64
	Kind    int
	S       Status
	R       Request
	Err     error
}

const class = "PCOffNotifierPilot1"

func scale(i int) int     { return (i*dpi + 48) / 96 }
func set(i int, s string) { ui("SetWindowTextW", fields[i], ws(s)) }
func get(i int) string {
	v := fields[i]
	n := ui("GetWindowTextLengthW", v)
	if n > 4096 {
		n = 4096
	}
	b := make([]uint16, n+1)
	ui("GetWindowTextW", v, uintptr(unsafe.Pointer(&b[0])), n+1)
	return syscall.UTF16ToString(b)
}
func enable(i int, yes bool) {
	var x uintptr
	if yes {
		x = 1
	}
	ui("EnableWindow", fields[i], x)
}
func child(i int, k, s string, x, y, wd, h int, flags uintptr) {
	ed := uintptr(0)
	if k == "EDIT" {
		ed = 0x200
	}
	v := ui("CreateWindowExW", ed, ws(k), ws(s), 0x50000000|flags, up(scale(x)), up(scale(y)), up(scale(wd)), up(scale(h)), w, uintptr(i), inst, 0)
	fields[i] = v
	ui("SendMessageW", v, 0x30, font, 1)
}
func label(i int, s string, x, y, wd, h int)  { child(i, "STATIC", s, x, y, wd, h, 0x80) }
func button(i int, s string, x, y, wd, h int) { child(i, "BUTTON", s, x, y, wd, h, 0x10000) }
func edit(i int, s string, x, y, wd, h int, flags uintptr, max int) {
	child(i, "EDIT", s, x, y, wd, h, 0x10000|flags)
	ui("SendMessageW", fields[i], 0xC5, uintptr(max), 0)
}
func initUI() {
	font, _, _ = gd.NewProc("CreateFontW").Call(up(-scale(16)), 0, 0, 0, 400, 0, 0, 0, 1, 0, 0, 5, 0, ws("Malgun Gothic"))
	label(1, "PC OFF   /   퇴근 알림", 20, 15, 560, 30)
	label(2, "퇴근할 때 파일을 저장하고 Windows 시작 메뉴에서 직접 종료하세요.\r\n알림을 계속 받으려면 창을 닫지 말고 최소화하세요.", 20, 48, 570, 48)
	label(3, "서버 주소", 20, 102, 88, 24)
	edit(10, p.Base, 114, 98, 465, 29, 0x80, 512)
	label(4, "장치 토큰", 20, 138, 88, 24)
	edit(11, "", 114, 134, 318, 29, 0x80|0x20, 512)
	button(13, "저장 · 연결", 445, 133, 134, 32)
	label(5, "등록 후 토큰 칸은 비워 두세요. 서버 변경 시 새 토큰이 필요합니다.", 20, 174, 560, 26)
	label(20, "", 20, 211, 560, 40)
	label(21, "", 20, 253, 560, 78)
	label(22, "", 20, 332, 560, 56)
	label(6, "연장(분)", 20, 399, 90, 26)
	edit(30, "30", 114, 395, 100, 30, 0x2000|0x80, 3)
	label(7, "신청 사유", 20, 440, 90, 26)
	edit(31, "", 114, 436, 465, 32, 0x80, 200)
	button(32, "연장 신청", 20, 484, 125, 34)
	button(33, "새로 고침", 155, 484, 125, 34)
	button(34, "알림 미리보기", 290, 484, 138, 34)
	button(35, "알림 앱 종료", 440, 484, 139, 34)
	label(40, "", 20, 537, 560, 68)
}
func syncUI() {
	set(20, netText)
	s := p.State
	if s == nil {
		set(21, "등록된 오늘 일정이 없습니다.")
		set(22, "")
	} else {
		txt := s.WorkDate + "   /   " + s.Employee + "   /   " + s.Device
		if !s.Workday {
			txt += "\r\n오늘은 비근무일입니다."
		} else {
			txt += "\r\n기본 퇴근 " + s.Cutoff.In(kst).Format("15:04") + "  ·  현재 퇴근 " + s.end().In(kst).Format("15:04") + " (한국시간)"
		}
		set(21, txt)
		r := s.Pending
		if r == nil {
			r = s.Latest
		}
		summary := "연장 신청 내역 없음"
		if r != nil {
			status := map[string]string{"pending": "승인 대기", "approved": "승인", "rejected": "반려", "expired": "만료"}[r.Status]
			if status == "" {
				status = r.Status
			}
			summary = fmt.Sprintf("최근 연장: %d분 · %s", r.Minutes, status)
			if r.Decision != "" {
				summary += " · " + r.Decision
			}
		}
		set(22, summary)
	}
	enable(13, !busyPost)
	enable(32, connected && s != nil && s.Workday && s.Pending == nil && !busyPost)
	enable(33, p.Token != "" && !busyGet && !busyPost)
	set(40, note)
}
func persist() {
	if err := save(p); err != nil {
		note = "로컬 저장 실패: 다음 실행 때 설정 또는 알림 상태가 유지되지 않을 수 있습니다."
	}
}
func network(k int, ap Apply) {
	a := API{p.Base, p.Token, tclient}
	v := version
	if k == 1 {
		busyGet = true
	} else {
		busyPost = true
	}
	go func() {
		r := reply{Version: v, Kind: k}
		if k == 1 {
			r.S, r.Err = a.status()
		} else {
			r.R, r.Err = a.submit(ap)
		}
		out <- r
		ui("PostMessageW", w, 0x8001, 0, 0)
	}()
}
func refresh() {
	if p.Token == "" || busyGet || busyPost {
		return
	}
	network(1, Apply{})
	syncUI()
}
func handleResult(r reply) {
	if r.Version != version {
		return
	}
	if r.Kind == 2 {
		busyPost = false
		if r.Err == nil {
			p.Retry = nil
			note = "신청이 접수되었습니다. 승인될 때까지 기존 퇴근 시간이 유지됩니다."
		} else {
			var e HTTPError
			if errors.As(r.Err, &e) && e.Code >= 400 && e.Code < 500 && e.Code != 408 && e.Code != 429 {
				p.Retry = nil
				note = "신청 미접수: " + r.Err.Error()
			} else {
				note = "접수 여부 미확인. 연결 후 같은 내용으로 다시 신청하면 중복 없이 확인합니다."
			}
		}
		persist()
		refresh()
		syncUI()
		return
	}
	busyGet = false
	now := time.Now()
	if r.Err != nil {
		connected = false
		netText = "오프라인 · " + r.Err.Error()
		if !p.At.IsZero() {
			netText += " · 최근 확인 " + p.At.In(kst).Format("01/02 15:04")
		}
		var e HTTPError
		if errors.As(r.Err, &e) && (e.Code == 401 || e.Code == 403) {
			p.State = nil
			p.At = time.Time{}
			authFailed = true
			persist()
		}
		next = now.Add(backoff)
		if backoff < 2*time.Minute {
			backoff *= 2
		}
	} else {
		authFailed = false
		connected = true
		backoff = 15 * time.Second
		next = now.Add(30 * time.Second)
		p.State = &r.S
		p.At = now
		p.RetryDate = normalizeRetryDate(p.RetryDate, r.S.WorkDate)
		if p.RetryDate == "" {
			p.Retry = nil
		}
		if r.S.Pending != nil || r.S.Latest != nil && p.Retry != nil && string(r.S.Latest.ID) == strconv.Quote(p.Retry.RequestID) {
			p.Retry = nil
		}
		for k := range p.Seen {
			if len(k) < 10 || k[:10] < r.S.WorkDate {
				delete(p.Seen, k)
			}
		}
		netText = "연결됨 · 최근 확인 " + now.In(kst).Format("15:04:05")
		persist()
	}
	syncUI()
	tick()
}
func normalizeRetryDate(old, cur string) string {
	if old != cur {
		return ""
	}
	return old
}
func showNotice(m int, preview bool) {
	if m == 0 {
		note = "퇴근 시간입니다. 작업을 저장한 뒤 Windows 시작 메뉴에서 PC를 직접 종료하세요."
	} else {
		note = fmt.Sprintf("퇴근 %d분 전입니다. 계속 근무하려면 연장을 신청하세요.", m)
	}
	if preview {
		note = "미리보기 · " + note
	} else if !connected {
		note = "오프라인 · 마지막 확인 일정 기준: " + note
	}
	set(40, note)
	ui("ShowWindow", w, 9)
	ui("SetForegroundWindow", w)
	ui("FlashWindow", w, 1)
	ui("MessageBeep", 0x40)
	ui("SetWindowPos", w, up(-1), 0, 0, 0, 0, 0x13)
	focusAt = time.Now().Add(4 * time.Second)
}
func tick() {
	now := time.Now()
	if !focusAt.IsZero() && !now.Before(focusAt) {
		ui("SetWindowPos", w, up(-2), 0, 0, 0, 0, 0x13)
		focusAt = time.Time{}
	}
	if !authFailed && !now.Before(next) && !busyGet && !busyPost && p.Token != "" {
		refresh()
	}
	if p.State == nil {
		return
	}
	age := now.Sub(p.At)
	if age < 0 || age > 20*time.Hour {
		return
	}
	if m := due(*p.State, p.State.ServerNow.Add(age), p.Seen); m >= 0 {
		showNotice(m, false)
		persist()
	}
}
func connect() {
	b, e := baseURL(get(10))
	t := strings.TrimSpace(get(11))
	if e != nil {
		note = e.Error()
		syncUI()
		return
	}
	if t == "" && b == p.Base {
		t = p.Token
	}
	if t == "" || strings.ContainsAny(t, " \r\n\t") {
		note = "관리자가 발급한 장치 토큰을 입력하세요."
		syncUI()
		return
	}
	if b != p.Base || t != p.Token {
		p = profile{Base: b, Token: t, Seen: History{}}
	}
	version++
	authFailed = false
	connected = false
	busyGet = false
	busyPost = false
	next = time.Now()
	note = ""
	netText = "연결 확인 중…"
	set(11, "")
	persist()
	refresh()
}
func request() {
	if !connected || busyPost || p.State == nil {
		return
	}
	n, e := strconv.Atoi(strings.TrimSpace(get(30)))
	reason := strings.TrimSpace(get(31))
	if e != nil || n < 1 || n > p.State.limit() || utf8.RuneCountInString(reason) < 1 || utf8.RuneCountInString(reason) > 200 {
		note = fmt.Sprintf("연장 시간(1~%d분)과 신청 사유(1~200자)를 확인하세요.", p.State.limit())
		syncUI()
		return
	}
	a, e := retryApply(p.Retry, n, reason)
	if e != nil {
		note = e.Error()
		set(30, strconv.Itoa(p.Retry.Minutes))
		set(31, p.Retry.Reason)
		syncUI()
		return
	}
	p.Retry = &a
	p.RetryDate = p.State.WorkDate
	note = "연장 신청 중…"
	persist()
	network(2, a)
	syncUI()
}
func proc(hwnd uintptr, msg uint32, x, y uintptr) uintptr {
	if taskbarCreated != 0 && msg == taskbarCreated {
		trayOK = icon(0)
		if !trayOK && ui("IsWindowVisible", hwnd) == 0 {
			ui("ShowWindow", hwnd, 4)
		}
		return 0
	}
	switch msg {
	case trayMessage:
		switch y {
		case 0x202, 0x203:
			restore()
		case 0x205, 0x7b:
			trayMenu()
		}
		return 0
	case 5:
		if x == 1 && trayOK {
			ui("ShowWindow", hwnd, 0)
			return 0
		}
	case 0x113:
		tick()
		return 0
	case 0x8001:
		select {
		case r := <-out:
			handleResult(r)
		default:
		}
		return 0
	case 0x218:
		if x == 7 || x == 18 {
			next = time.Now()
			connected = false
			netText = "절전 복귀 · 서버 일정 재확인 중"
			syncUI()
			tick()
		}
		return 1
	case 0x111:
		switch x & 0xFFFF {
		case 13:
			connect()
		case 32:
			request()
		case 33:
			authFailed = false
			refresh()
		case 34:
			showNotice(5, true)
		case 35:
			ui("PostMessageW", hwnd, 0x10, 0, 0)
		}
		return 0
	case 0x10:
		if ui("MessageBoxW", hwnd, ws("알림 앱만 종료합니다. PC는 계속 켜져 있고, 다시 열기 전에는 퇴근 알림을 받지 않습니다. 종료할까요?"), ws("퇴근 알림 종료"), 0x124) == 6 {
			ui("DestroyWindow", hwnd)
		}
		return 0
	case 2:
		if trayOK {
			icon(2)
			trayOK = false
		}
		ui("PostQuitMessage", 0)
		return 0
	}
	return ui("DefWindowProcW", hwnd, uintptr(msg), x, y)
}
func main() {
	runtime.LockOSThread()
	ui("SetProcessDPIAware")
	m, _, e := sysK.NewProc("CreateMutexW").Call(0, 0, ws("Local\\PCOffNotifierPilot1"))
	if m != 0 {
		defer sysK.NewProc("CloseHandle").Call(m)
		if e == syscall.Errno(183) {
			old := ui("FindWindowW", ws(class), 0)
			if old != 0 {
				ui("ShowWindow", old, 9)
				ui("SetForegroundWindow", old)
			}
			return
		}
	}
	inst, _, _ = sysK.NewProc("GetModuleHandleW").Call(0)
	dc := ui("GetDC", 0)
	d, _, _ := gd.NewProc("GetDeviceCaps").Call(dc, 88)
	ui("ReleaseDC", 0, dc)
	if d >= 72 && d <= 384 {
		dpi = int(d)
	}
	name := ptr(class)
	c := wc{Proc: syscall.NewCallback(proc), Instance: inst, Icon: ui("LoadIconW", 0, 32512), Cursor: ui("LoadCursorW", 0, 32512), Bg: 16, Name: name}
	if ui("RegisterClassW", uintptr(unsafe.Pointer(&c))) == 0 {
		return
	}
	w = ui("CreateWindowExW", 0x10000, uintptr(unsafe.Pointer(name)), ws("퇴근 알림 · PC OFF"), 0x00CA0000, 0x80000000, 0x80000000, up(scale(628)), up(scale(655)), 0, 0, inst, 0)
	if w == 0 {
		return
	}
	var err error
	p, err = readProfile()
	if err != nil && !os.IsNotExist(err) {
		p = profile{}
		note = "저장된 설정을 읽을 수 없습니다. 장치를 다시 등록하세요."
	}
	if p.Seen == nil {
		p.Seen = History{}
	}
	if p.Base != "" {
		if _, e := baseURL(p.Base); e != nil {
			p = profile{Seen: History{}}
		}
	}
	initUI()
	taskbarCreated = uint32(ui("RegisterWindowMessageW", ws("TaskbarCreated")))
	trayOK = icon(0)
	if p.Retry != nil {
		set(30, strconv.Itoa(p.Retry.Minutes))
		set(31, p.Retry.Reason)
		note = "직전 연장 신청의 접수 여부를 확인 중입니다."
	}
	if p.State != nil && !p.At.IsZero() {
		netText = "오프라인 · 최근 확인 " + p.At.In(kst).Format("01/02 15:04")
	}
	syncUI()
	ui("ShowWindow", w, 5)
	ui("UpdateWindow", w)
	ui("SetTimer", w, 1, 1000, 0)
	tick()
	var event msg
	for {
		n := int32(ui("GetMessageW", uintptr(unsafe.Pointer(&event)), 0, 0, 0))
		if n <= 0 {
			break
		}
		if ui("IsDialogMessageW", w, uintptr(unsafe.Pointer(&event))) == 0 {
			ui("TranslateMessage", uintptr(unsafe.Pointer(&event)))
			ui("DispatchMessageW", uintptr(unsafe.Pointer(&event)))
		}
	}
	if font != 0 {
		gd.NewProc("DeleteObject").Call(font)
	}
}
