package main

import (
	"bytes"
	"crypto/rand"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

type Request struct {
	Decision string          `json:"decision_note"`
	ID       json.RawMessage `json:"id"`
	Status   string          `json:"status"`
	Minutes  int             `json:"minutes"`
	Reason   string          `json:"reason"`
}
type Status struct {
	ServerNow  time.Time  `json:"server_now"`
	WorkDate   string     `json:"work_date"`
	Cutoff     time.Time  `json:"cutoff"`
	Warning    []int      `json:"warning_minutes"`
	Latest     *Request   `json:"latest_request"`
	Pending    *Request   `json:"pending_request"`
	Approved   *time.Time `json:"approved_until"`
	Enforce    bool       `json:"enforce"`
	Employee   string     `json:"employee_name"`
	Device     string     `json:"device_name"`
	MaxMinutes int        `json:"max_minutes"`
	Workday    bool       `json:"workday"`
}
type Apply struct {
	Minutes   int    `json:"minutes"`
	Reason    string `json:"reason"`
	RequestID string `json:"request_id"`
}
type History map[string]int

func (s Status) valid() error {
	_, e := time.Parse("2006-01-02", s.WorkDate)
	if s.Enforce || s.ServerNow.IsZero() || e != nil || (s.Workday && s.Cutoff.IsZero()) {
		return errors.New("호환되지 않는 근무 정책")
	}
	return nil
}
func (s Status) end() time.Time {
	if s.Approved != nil && s.Approved.After(s.Cutoff) {
		return *s.Approved
	}
	return s.Cutoff
}

var kst = time.FixedZone("KST", 9*3600)

func due(s Status, now time.Time, h History) int {
	if h == nil || !s.Workday || s.valid() != nil {
		return -1
	}
	end := s.end()
	if end.Before(now.Add(-8*time.Hour)) || now.In(kst).Format("2006-01-02") > end.In(kst).Format("2006-01-02") {
		return -1
	}
	key := s.WorkDate + "|" + end.UTC().Format(time.RFC3339Nano)
	last, has := h[key]
	best := -1
	for _, m := range s.Warning {
		if m < 0 || m > 120 || (has && m >= last) || now.Before(end.Add(-time.Duration(m)*time.Minute)) {
			continue
		}
		if best == -1 || m < best {
			best = m
		}
	}
	if best >= 0 {
		h[key] = best
	}
	return best
}
func baseURL(raw string) (string, error) {
	u, e := url.Parse(strings.TrimSpace(raw))
	if e != nil || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/") || u.Opaque != "" {
		return "", errors.New("서버 주소는 경로·계정 없이 입력하세요")
	}
	host := u.Hostname()
	loop := host == "localhost" || net.ParseIP(host).IsLoopback()
	if u.Scheme != "https" && !(u.Scheme == "http" && loop) {
		return "", errors.New("HTTPS가 필요합니다 (같은 PC의 localhost 테스트만 HTTP 허용)")
	}
	return u.Scheme + "://" + u.Host, nil
}
func nonce() string {
	var a [16]byte
	if _, e := rand.Read(a[:]); e != nil {
		panic(e)
	}
	a[6] = a[6]&15 | 64
	a[8] = a[8]&63 | 128
	return fmt.Sprintf("%x-%x-%x-%x-%x", a[:4], a[4:6], a[6:8], a[8:10], a[10:])
}

type API struct {
	Base, Token string
	Client      *http.Client
}

func safeClient() *http.Client {
	return &http.Client{Timeout: 8 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
}

type HTTPError struct{ Code int }

func (e HTTPError) Error() string {
	switch e.Code {
	case 400, 422:
		return "입력값 또는 신청 가능 시간을 확인하세요"
	case 401, 403:
		return "장치 인증이 거절되었습니다. 등록 토큰을 확인하세요"
	case 409:
		return "이미 처리 중이거나 현재 신청할 수 없습니다"
	case 429:
		return "요청이 많습니다. 잠시 뒤 다시 시도하세요"
	}
	return fmt.Sprintf("서버 응답 HTTP %d", e.Code)
}
func (a API) call(method, path string, in, out any) error {
	var body io.Reader
	if in != nil {
		b, e := json.Marshal(in)
		if e != nil {
			return e
		}
		body = bytes.NewReader(b)
	}
	r, e := http.NewRequest(method, a.Base+path, body)
	if e != nil {
		return e
	}
	r.Header.Set("Authorization", "Bearer "+a.Token)
	r.Header.Set("Accept", "application/json")
	if body != nil {
		r.Header.Set("Content-Type", "application/json")
	}
	resp, e := a.Client.Do(r)
	if e != nil {
		return errors.New("서버 연결 실패 (주소·네트워크·인증서 확인)")
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode > 299 {
		return HTTPError{resp.StatusCode}
	}
	b, e := io.ReadAll(io.LimitReader(resp.Body, 65537))
	if e != nil || len(b) > 65536 || json.Unmarshal(b, out) != nil {
		return errors.New("서버 응답 형식 확인 필요")
	}
	return nil
}
func (a API) status() (Status, error) {
	var s Status
	e := a.call("GET", "/api/v1/status", nil, &s)
	if e == nil {
		e = s.valid()
	}
	return s, e
}
func (a API) submit(p Apply) (Request, error) {
	var r Request
	e := a.call("POST", "/api/v1/requests", p, &r)
	return r, e
}

func retryApply(p *Apply, n int, reason string) (Apply, error) {
	if p != nil {
		if p.Minutes == n && p.Reason == reason {
			return *p, nil
		}
		return Apply{}, errors.New("직전 신청의 접수 여부가 확인되지 않았습니다. 먼저 기존 시간·사유로 재확인하세요.")
	}
	return Apply{n, reason, nonce()}, nil
}

func (s Status) limit() int {
	if s.MaxMinutes > 0 && s.MaxMinutes <= 720 {
		return s.MaxMinutes
	}
	return 240
}
