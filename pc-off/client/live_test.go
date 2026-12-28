//go:build integration

package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"
)

// Runs against ONLY a temporary seeded fixture on numeric loopback. Credentials
// are provided by a test harness; this must not target people's machines.
func TestLiveEmployeeToManager(t *testing.T) {
	b, token := os.Getenv("PCOFF_LIVE_FIXTURE"), os.Getenv("PCOFF_LIVE_TOKEN")
	u, e := url.Parse(b)
	if e != nil || u.Hostname() != "127.0.0.1" || token == "" {
		t.Skip("requires ephemeral localhost fixture")
	}
	api := API{b, token, safeClient()}
	s, e := api.status()
	if e != nil || s.Employee != "fixture-employee" || s.MaxMinutes != 240 {
		t.Fatal("status", e)
	}
	req := Apply{30, "테스트 승인", nonce()}
	r, e := api.submit(req)
	if e != nil || r.Status != "pending" {
		t.Fatal(r, e)
	}
	again, e := api.submit(req)
	if e != nil || string(r.ID) != string(again.ID) {
		t.Fatal(e)
	}
	s, e = api.status()
	if e != nil || s.Pending == nil || s.end() != s.Cutoff {
		t.Fatal("pending", e)
	}
	jar, _ := cookiejar.New(nil)
	mgr := &http.Client{Jar: jar, Timeout: 5 * time.Second}
	login, _ := mgr.Post(b+"/api/admin/login", "application/json", strings.NewReader(`{"username":"fixture-manager","password":"fixture-only-12345"}`))
	if login == nil {
		t.Fatal("login")
	}
	var csrf struct {
		CSRF string `json:"csrf"`
	}
	json.NewDecoder(login.Body).Decode(&csrf)
	login.Body.Close()
	if csrf.CSRF == "" {
		t.Fatal("missing csrf")
	}
	decision := func(id, action, note string) {
		d, _ := json.Marshal(map[string]string{"decision": action, "note": note})
		q, _ := http.NewRequest(http.MethodPost, b+"/api/admin/requests/"+id+"/decision", bytes.NewReader(d))
		q.Header.Set("X-CSRF-Token", csrf.CSRF)
		q.Header.Set("Content-Type", "application/json")
		res, err := mgr.Do(q)
		if err != nil {
			t.Fatal(err)
		}
		defer res.Body.Close()
		if res.StatusCode != 200 {
			d, _ := io.ReadAll(res.Body)
			t.Fatalf("decision %s %d %s", action, res.StatusCode, d)
		}
	}
	decision(req.RequestID, "approve", "업무 확인")
	s, e = api.status()
	if e != nil || s.Pending != nil || s.Approved == nil || s.Latest == nil || s.Latest.Decision != "업무 확인" || s.Latest.Status != "approved" || s.end().Sub(s.Cutoff) != 30*time.Minute {
		t.Fatal("approval", s, e)
	}
	req = Apply{20, "테스트 반려", nonce()}
	_, e = api.submit(req)
	if e != nil {
		t.Fatal(e)
	}
	decision(req.RequestID, "reject", "기존 연장으로 충분")
	s, e = api.status()
	if e != nil || s.Pending != nil || s.Latest == nil || s.Latest.Status != "rejected" || s.Latest.Decision != "기존 연장으로 충분" || s.end().Sub(s.Cutoff) != 30*time.Minute {
		t.Fatal("rejection", s, e)
	}
}
