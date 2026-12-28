//go:build windows

package main

import (
	"syscall"
	"unsafe"
)

// NOTIFYICONDATAW on amd64. Call in the default (legacy callback) mode, so
// uID is wParam and the notification code is lParam. No balloon/toast service
// is required for the reminder window.
type iconData struct {
	Size                uint32
	Wnd                 uintptr
	ID, Flags, Callback uint32
	Icon                uintptr
	Tip                 [128]uint16
	State, StateMask    uint32
	Info                [256]uint16
	Version             uint32
	Title               [64]uint16
	InfoFlags           uint32
	Guid                [16]byte
	Balloon             uintptr
}

var shell = syscall.NewLazyDLL("shell32.dll").NewProc("Shell_NotifyIconW")
var trayOK bool
var taskbarCreated uint32

const trayMessage = 0x8002

func icon(action uintptr) bool {
	d := iconData{Wnd: w, ID: 1, Flags: 1 | 2 | 4, Callback: trayMessage, Icon: ui("LoadIconW", 0, 32516)}
	d.Size = uint32(unsafe.Sizeof(d))
	txt, _ := syscall.UTF16FromString("PC OFF · 퇴근 알림 (클릭하여 열기)")
	copy(d.Tip[:], txt)
	v, _, _ := shell.Call(action, uintptr(unsafe.Pointer(&d)))
	return v != 0
}
func restore() { ui("ShowWindow", w, 9); ui("SetForegroundWindow", w) }
func trayMenu() {
	menu := ui("CreatePopupMenu")
	if menu == 0 {
		restore()
		return
	}
	defer ui("DestroyMenu", menu)
	ui("AppendMenuW", menu, 0, 101, ws("퇴근 알림 열기"))
	ui("AppendMenuW", menu, 0, 102, ws("알림 앱 종료…"))
	var pt [2]int32
	ui("GetCursorPos", uintptr(unsafe.Pointer(&pt[0])))
	ui("SetForegroundWindow", w)
	choice := ui("TrackPopupMenu", menu, 0x102, up(int(pt[0])), up(int(pt[1])), 0, w, 0)
	ui("PostMessageW", w, 0, 0, 0)
	if choice == 101 {
		restore()
	} else if choice == 102 {
		restore()
		ui("PostMessageW", w, 0x10, 0, 0)
	}
}
