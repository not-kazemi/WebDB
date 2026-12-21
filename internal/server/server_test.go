package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"webdb/internal/realtime"
	"webdb/internal/store"
)

func newTestEnv(t *testing.T) (*httptest.Server, *store.Store) {
	t.Helper()
	st, err := store.Open(t.TempDir())
	if err != nil {
		t.Fatalf("store.Open failed: %v", err)
	}
	broker := realtime.NewBroker()
	mockWeb := fstest.MapFS{
		"index.html": {Data: []byte("<!DOCTYPE html><html lang='hu'><body>WebDB Teszt</body></html>")},
	}
	handler := New(st, broker, mockWeb, 8080, st.DataDir())
	ts := httptest.NewServer(handler)
	t.Cleanup(ts.Close)
	return ts, st
}

func newClient(t *testing.T) *http.Client {
	t.Helper()
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatalf("cookiejar.New failed: %v", err)
	}
	return &http.Client{Jar: jar, Timeout: 5 * time.Second}
}

func doJSON(t *testing.T, client *http.Client, method, url string, body any) (*http.Response, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("json.Marshal failed: %v", err)
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, url, reader)
	if err != nil {
		t.Fatalf("http.NewRequest failed: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s failed: %v", method, url, err)
	}
	defer resp.Body.Close()

	raw, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("ReadAll failed: %v", err)
	}
	out := map[string]any{}
	if len(bytes.TrimSpace(raw)) > 0 {
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatalf("unexpected non-JSON response (%d): %s", resp.StatusCode, string(raw))
		}
	}
	return resp, out
}

func TestMultiClientPasscodeChangeInvalidatesAllAndNotifiesSSE(t *testing.T) {
	ts, _ := newTestEnv(t)
	clientA := newClient(t)
	clientB := newClient(t)

	// Uninitialized status
	resp, data := doJSON(t, clientA, http.MethodGet, ts.URL+"/api/auth/status", nil)
	if resp.StatusCode != http.StatusOK || data["initialized"] != false || data["authenticated"] != false {
		t.Fatalf("unexpected initial auth status: %d %#v", resp.StatusCode, data)
	}

	// Unauthenticated API access must return 401
	resp, _ = doJSON(t, clientA, http.MethodGet, ts.URL+"/api/data", nil)
	if resp.StatusCode != http.StatusUnauthorized {
		t.Fatalf("expected 401 before setup, got %d", resp.StatusCode)
	}

	// Client A rejects blank app name
	resp, _ = doJSON(t, clientA, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{"appName": "  ", "passcode": "teszt1234"})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for blank appName, got %d", resp.StatusCode)
	}

	// Client A performs first-launch database name + passcode setup
	resp, data = doJSON(t, clientA, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{"appName": "Kovács Műhely", "passcode": "teszt1234"})
	if resp.StatusCode != http.StatusCreated || data["authenticated"] != true || data["appName"] != "Kovács Műhely" {
		t.Fatalf("setup failed: %d %#v", resp.StatusCode, data)
	}

	// Client B logs in with the same passcode
	resp, data = doJSON(t, clientB, http.MethodPost, ts.URL+"/api/auth/login", map[string]any{"passcode": "teszt1234"})
	if resp.StatusCode != http.StatusOK || data["authenticated"] != true || data["appName"] != "Kovács Műhely" {
		t.Fatalf("clientB login failed: %d %#v", resp.StatusCode, data)
	}

	// Client B opens SSE stream
	sseCtx, sseCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer sseCancel()
	sseReq, err := http.NewRequestWithContext(sseCtx, http.MethodGet, ts.URL+"/api/events", nil)
	if err != nil {
		t.Fatalf("NewRequestWithContext failed: %v", err)
	}
	sseClient := &http.Client{Jar: clientB.Jar}
	sseResp, err := sseClient.Do(sseReq)
	if err != nil {
		t.Fatalf("SSE connect failed: %v", err)
	}
	defer sseResp.Body.Close()
	if sseResp.StatusCode != http.StatusOK {
		t.Fatalf("expected SSE 200, got %d", sseResp.StatusCode)
	}

	eventCh := make(chan string, 4)
	go func() {
		scanner := bufio.NewScanner(sseResp.Body)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, "event: ") {
				eventCh <- strings.TrimPrefix(line, "event: ")
			}
		}
	}()

	// Wait for connected event
	select {
	case ev := <-eventCh:
		if ev != "connected" {
			t.Fatalf("expected connected event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SSE connected event")
	}

	// Client A renames the database — must broadcast settings_changed over SSE
	resp, renameData := doJSON(t, clientA, http.MethodPut, ts.URL+"/api/settings/name", map[string]any{
		"appName": "Kovács Műhely 2026",
	})
	if resp.StatusCode != http.StatusOK || renameData["appName"] != "Kovács Műhely 2026" {
		t.Fatalf("rename failed: %d %#v", resp.StatusCode, renameData)
	}
	select {
	case ev := <-eventCh:
		if ev != "settings_changed" {
			t.Fatalf("expected settings_changed event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for settings_changed SSE event")
	}

	// Client A changes passcode — must broadcast auth_invalidated and return 401 on BOTH clients
	resp, _ = doJSON(t, clientA, http.MethodPost, ts.URL+"/api/auth/change-passcode", map[string]any{
		"currentPasscode": "teszt1234",
		"newPasscode":     "ujjelszo5678",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("change-passcode failed with status %d", resp.StatusCode)
	}

	select {
	case ev := <-eventCh:
		if ev != "auth_invalidated" {
			t.Fatalf("expected auth_invalidated event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for auth_invalidated SSE event")
	}

	respA, _ := doJSON(t, clientA, http.MethodGet, ts.URL+"/api/data", nil)
	if respA.StatusCode != http.StatusUnauthorized {
		t.Fatalf("clientA must receive 401 after passcode change, got %d", respA.StatusCode)
	}
	respB, _ := doJSON(t, clientB, http.MethodGet, ts.URL+"/api/data", nil)
	if respB.StatusCode != http.StatusUnauthorized {
		t.Fatalf("clientB must receive 401 after passcode change, got %d", respB.StatusCode)
	}

	// Logged-out auth status still exposes the custom appName for the login screen
	respStatus, statusData := doJSON(t, clientB, http.MethodGet, ts.URL+"/api/auth/status", nil)
	if respStatus.StatusCode != http.StatusOK || statusData["appName"] != "Kovács Műhely 2026" {
		t.Fatalf("expected logged-out status to include updated appName, got %d %#v", respStatus.StatusCode, statusData)
	}
}

func TestFieldAndRecordCRUDWithSoftDeleteRestore(t *testing.T) {
	ts, _ := newTestEnv(t)
	client := newClient(t)

	doJSON(t, client, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{"appName": "Teszt Adatbázis", "passcode": "teszt1234"})

	// Create fields
	resp, fieldRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name":     "Munka neve",
		"type":     "text",
		"required": true,
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create field failed: %d %#v", resp.StatusCode, fieldRes)
	}
	fieldObj := fieldRes["field"].(map[string]any)
	fNameID := fieldObj["id"].(string)

	resp, numRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name": "Mennyiség",
		"type": "number",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create number field failed: %d", resp.StatusCode)
	}
	fQtyID := numRes["field"].(map[string]any)["id"].(string)

	// Create record
	resp, recRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/records", map[string]any{
		"values": map[string]any{
			fNameID: "Öntvény javítás",
			fQtyID:  7,
		},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create record failed: %d %#v", resp.StatusCode, recRes)
	}
	recID := recRes["record"].(map[string]any)["id"].(string)

	// Update record
	resp, updRes := doJSON(t, client, http.MethodPut, ts.URL+"/api/records/"+recID, map[string]any{
		"values": map[string]any{
			fNameID: "Öntvény javítás (sürgős)",
			fQtyID:  10,
		},
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("update record failed: %d %#v", resp.StatusCode, updRes)
	}

	// Soft-delete record
	resp, delRes := doJSON(t, client, http.MethodDelete, ts.URL+"/api/records/"+recID, nil)
	if resp.StatusCode != http.StatusOK || delRes["trashCount"].(float64) != 1 {
		t.Fatalf("soft delete failed: %d %#v", resp.StatusCode, delRes)
	}

	// Verify active empty and trash has 1 item
	_, dataRes := doJSON(t, client, http.MethodGet, ts.URL+"/api/data", nil)
	if len(dataRes["records"].([]any)) != 0 || dataRes["trashCount"].(float64) != 1 {
		t.Fatalf("unexpected data after delete: %#v", dataRes)
	}

	_, trashRes := doJSON(t, client, http.MethodGet, ts.URL+"/api/trash", nil)
	items := trashRes["items"].([]any)
	if len(items) != 1 {
		t.Fatalf("expected 1 trash item, got %d", len(items))
	}

	// Restore record
	resp, _ = doJSON(t, client, http.MethodPost, ts.URL+"/api/trash/"+recID+"/restore", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("restore failed: %d", resp.StatusCode)
	}
	_, dataAfter := doJSON(t, client, http.MethodGet, ts.URL+"/api/data", nil)
	if len(dataAfter["records"].([]any)) != 1 || dataAfter["trashCount"].(float64) != 0 {
		t.Fatalf("unexpected data after restore: %#v", dataAfter)
	}

	// Server info endpoint works
	resp, infoRes := doJSON(t, client, http.MethodGet, ts.URL+"/api/server-info", nil)
	if resp.StatusCode != http.StatusOK || infoRes["localUrl"] != "http://localhost:8080" {
		t.Fatalf("unexpected server-info: %d %#v", resp.StatusCode, infoRes)
	}
}
