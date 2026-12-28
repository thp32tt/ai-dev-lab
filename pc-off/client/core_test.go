package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func at(s string) time.Time { return time.Date(2026, 12, 28, 0, 0, 0, 0, time.UTC).Add(mustdur(s)) }
func mustdur(s string) time.Duration {
	v, e := time.ParseDuration(s)
	if e != nil {
		panic(e)
	}
	return v
}
func sample() Status {
	return Status{ServerNow: at("8h"), WorkDate: "2026-12-28", Cutoff: at("8h30m"), Warning: []int{15, 5, 0}, Workday: true}
}
func TestWindowAndWake(t *testing.T) {
	s := sample()
	h := History{}
	for _, c := range []struct {
		n    string
		want int
	}{{"8h", -1}, {"8h15m", 15}, {"8h24m", -1}, {"8h25m", 5}, {"8h29m", -1}, {"8h30m", 0}, {"8h45m", -1}} {
		if got := due(s, at(c.n), h); got != c.want {
			t.Fatal(c, got)
		}
	}
	h = History{}
	if due(s, at("8h27m"), h) != 5 || due(s, at("8h28m"), h) != -1 {
		t.Fatal(h)
	}
	if due(s, at("8h40m"), History{}) != 0 {
		t.Fatal("resume")
	}
}
func TestApprovedNotPendingChangesCutoff(t *testing.T) {
	s := sample()
	s.Pending = &Request{Status: "pending", Minutes: 60}
	h := History{}
	if due(s, at("8h30m"), h) != 0 {
		t.Fatal("pending")
	}
	x := at("9h30m")
	s.Approved = &x
	if due(s, at("8h31m"), h) != -1 || due(s, at("9h15m"), h) != 15 {
		t.Fatal(h)
	}
	s.Workday = false
	if due(s, at("9h30m"), h) != -1 {
		t.Fatal("nonwork")
	}
}
func TestOldAndInvalid(t *testing.T) {
	s := sample()
	if due(s, at("25h"), History{}) != -1 {
		t.Fatal("stale")
	}
	s.Enforce = true
	if s.valid() == nil {
		t.Fatal("enforcement not supported")
	}
	s = sample()
	s.WorkDate = ""
	if s.valid() == nil {
		t.Fatal("missing date")
	}
}
func TestEndpoint(t *testing.T) {
	for _, s := range []string{"http://192.168.0.2", "file:///a", "https://u:p@host", "https://ok/?secret=a", "https://ok/#a", "https://ok/other", "http://localhost.example.org"} {
		if _, e := baseURL(s); e == nil {
			t.Fatal(s)
		}
	}
	for _, s := range []string{"https://intranet:8443/", "http://127.0.0.1:8080", "http://[::1]:8080"} {
		if _, e := baseURL(s); e != nil {
			t.Fatal(s, e)
		}
	}
}
func TestClientContract(t *testing.T) {
	var n int
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer tester" {
			t.Error("auth")
		}
		switch r.URL.Path {
		case "/api/v1/status":
			json.NewEncoder(w).Encode(sample())
		case "/api/v1/requests":
			var a Apply
			json.NewDecoder(r.Body).Decode(&a)
			if a.Minutes != 30 || a.Reason != "장애 처리" || a.RequestID != "same" {
				t.Error(a)
			}
			w.WriteHeader(http.StatusCreated)
			io.WriteString(w, `{"id":1,"status":"pending","minutes":30,"reason":"장애 처리"}`)
		default:
			t.Error(r.URL.Path)
		}
		n++
	}))
	defer ts.Close()
	a := API{ts.URL, "tester", safeClient()}
	if _, e := a.status(); e != nil {
		t.Fatal(e)
	}
	if _, e := a.submit(Apply{30, "장애 처리", "same"}); e != nil {
		t.Fatal(e)
	}
	if n != 2 {
		t.Fatal(n)
	}
}
func TestNoRedirectTokenLeak(t *testing.T) {
	var visited bool
	sink := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { visited = true }))
	defer sink.Close()
	src := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { http.Redirect(w, r, sink.URL, 307) }))
	defer src.Close()
	_, e := (API{src.URL, "secret", safeClient()}).status()
	if e == nil || visited {
		t.Fatal("redirect")
	}
}
func TestAuthErrorAndNetworkErrorSeparate(t *testing.T) {
	ts := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(403); io.WriteString(w, "secret!") }))
	defer ts.Close()
	a := API{ts.URL, "p", safeClient()}
	_, e := a.status()
	var v HTTPError
	if !errors.As(e, &v) || v.Code != 403 || strings.Contains(e.Error(), "secret") {
		t.Fatal(e)
	}
}
func TestNonce(t *testing.T) {
	a := nonce()
	b := nonce()
	if a == b || len(a) != 36 || a[14] != '4' {
		t.Fatal(a, b)
	}
}

func TestResultFields(t *testing.T) {
	var s Status
	if json.Unmarshal([]byte(`{"latest_request":{"id":"abc","minutes":30,"status":"rejected","decision_note":"업무 정리"}}`), &s) != nil || s.Latest == nil || s.Latest.Decision != "업무 정리" {
		t.Fatal("missing rejection reason")
	}
}
func TestRetryIdentity(t *testing.T) {
	p := &Apply{30, "장애 처리", "fixed-id"}
	a, e := retryApply(p, 30, "장애 처리")
	if e != nil || a.RequestID != "fixed-id" {
		t.Fatal(a, e)
	}
	if _, e = retryApply(p, 60, "다른 사유"); e == nil {
		t.Fatal("ambiguous prior request")
	}
	if a, e = retryApply(nil, 30, "장애 처리"); e != nil || len(a.RequestID) != 36 {
		t.Fatal(a, e)
	}
}

func TestConfigurableLimit(t *testing.T) {
	if (Status{MaxMinutes: 480}).limit() != 480 || (Status{}).limit() != 240 || (Status{MaxMinutes: 900}).limit() != 240 {
		t.Fatal("policy limit")
	}
}
