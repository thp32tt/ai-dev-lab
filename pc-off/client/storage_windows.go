//go:build windows

package main

import (
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"runtime"
	"syscall"
	"time"
	"unsafe"
)

type profile struct {
	Base, Token string
	State       *Status
	At          time.Time
	Seen        History
	Retry       *Apply
	RetryDate   string
}
type blob struct {
	N uint32
	P *byte
}

var crypt = syscall.NewLazyDLL("crypt32.dll")
var sysK = syscall.NewLazyDLL("kernel32.dll")

func protect(b []byte, encrypt bool) ([]byte, error) {
	if len(b) == 0 {
		return nil, errors.New("empty profile")
	}
	in := blob{uint32(len(b)), &b[0]}
	var out blob
	name := "CryptProtectData"
	if !encrypt {
		name = "CryptUnprotectData"
	}
	ok, _, e := crypt.NewProc(name).Call(uintptr(unsafe.Pointer(&in)), 0, 0, 0, 0, 1, uintptr(unsafe.Pointer(&out)))
	runtime.KeepAlive(b)
	if ok == 0 {
		return nil, e
	}
	defer sysK.NewProc("LocalFree").Call(uintptr(unsafe.Pointer(out.P)))
	if out.P == nil || out.N == 0 || out.N > 1<<20 {
		return nil, errors.New("invalid profile")
	}
	return append([]byte(nil), unsafe.Slice(out.P, int(out.N))...), nil
}
func profilePath() (string, error) {
	d := os.Getenv("LOCALAPPDATA")
	if d == "" {
		return "", errors.New("LOCALAPPDATA 없음")
	}
	return filepath.Join(d, "PCOffNotifier", "profile.dat"), nil
}
func save(p profile) error {
	path, e := profilePath()
	if e != nil {
		return e
	}
	if e = os.MkdirAll(filepath.Dir(path), 0700); e != nil {
		return e
	}
	b, e := json.Marshal(p)
	if e != nil {
		return e
	}
	b, e = protect(b, true)
	if e != nil {
		return e
	}
	f, e := os.CreateTemp(filepath.Dir(path), "profile-*.tmp")
	if e != nil {
		return e
	}
	defer os.Remove(f.Name())
	if _, e = f.Write(b); e == nil {
		e = f.Sync()
	}
	ce := f.Close()
	if e == nil {
		e = ce
	}
	if e != nil {
		return e
	}
	return os.Rename(f.Name(), path)
}
func readProfile() (profile, error) {
	var p profile
	fn, e := profilePath()
	if e != nil {
		return p, e
	}
	b, e := os.ReadFile(fn)
	if e != nil {
		return p, e
	}
	b, e = protect(b, false)
	if e != nil {
		return p, e
	}
	e = json.Unmarshal(b, &p)
	return p, e
}
