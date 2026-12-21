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
		"index.html": {Data: []byte("<!DOCTYPE html><html lang='hu'><body>Teszt</body></html>")},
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

func TestTwoPartySSESettingsPasscodeInvalidation(t *testing.T) {
	ts, _ := newTestEnv(t)
	clientA := newClient(t)
	clientB := newClient(t)

	// Uninitialized status
	resp, data := doJSON(t, clientA, http.MethodGet, ts.URL+"/api/auth/status", nil)
	if resp.StatusCode != http.StatusOK || data["initialized"] != false || data["authenticated"] != false {
		t.Fatalf("unexpected initial auth status: %d %#v", resp.StatusCode, data)
	}

	// Reject blank app name
	resp, _ = doJSON(t, clientA, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{
		"appName":        "  ",
		"party1Passcode": "elso1234",
	})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("expected 400 for blank appName, got %d", resp.StatusCode)
	}

	// Client A sets up two parties
	resp, data = doJSON(t, clientA, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{
		"appName":        "Közös nyilvántartás",
		"party1Name":     "1. fél",
		"party1Passcode": "elso1234",
		"party2Enabled":  true,
		"party2Name":     "2. fél",
		"party2Passcode": "masodik5678",
	})
	if resp.StatusCode != http.StatusCreated || data["authenticated"] != true || data["appName"] != "Közös nyilvántartás" {
		t.Fatalf("setup failed: %d %#v", resp.StatusCode, data)
	}

	// Client B logs in as party 2
	resp, data = doJSON(t, clientB, http.MethodPost, ts.URL+"/api/auth/login", map[string]any{"passcode": "masodik5678"})
	if resp.StatusCode != http.StatusOK || data["currentParty"].(map[string]any)["name"] != "2. fél" {
		t.Fatalf("clientB login failed: %d %#v", resp.StatusCode, data)
	}

	// Client B opens SSE stream — verify 2 KB comment padding precedes event: connected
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

	eventCh := make(chan string, 6)
	sawPadding := make(chan bool, 1)
	go func() {
		scanner := bufio.NewScanner(sseResp.Body)
		for scanner.Scan() {
			line := scanner.Text()
			if strings.HasPrefix(line, ":") && len(line) >= 2048 {
				select {
				case sawPadding <- true:
				default:
				}
			}
			if strings.HasPrefix(line, "event: ") {
				eventCh <- strings.TrimPrefix(line, "event: ")
			}
		}
	}()

	select {
	case <-sawPadding:
	case <-time.After(2 * time.Second):
		t.Fatal("expected 2KB SSE padding comment line for proxy flush")
	}

	select {
	case ev := <-eventCh:
		if ev != "connected" {
			t.Fatalf("expected connected event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for SSE connected event")
	}

	// Client A renames database — broadcasts settings_changed
	resp, renameData := doJSON(t, clientA, http.MethodPut, ts.URL+"/api/settings/name", map[string]any{
		"appName": "Közös lista 2026",
	})
	if resp.StatusCode != http.StatusOK || renameData["appName"] != "Közös lista 2026" {
		t.Fatalf("rename failed: %d %#v", resp.StatusCode, renameData)
	}
	if ev := <-eventCh; ev != "settings_changed" {
		t.Fatalf("expected settings_changed event, got %q", ev)
	}

	// Client A renames parties only — no logout, broadcasts settings_changed
	resp, partyRes := doJSON(t, clientA, http.MethodPut, ts.URL+"/api/settings/parties", map[string]any{
		"party1Name":    "Első fél",
		"party2Enabled": true,
		"party2Name":    "Partner fél",
	})
	if resp.StatusCode != http.StatusOK || partyRes["reauthentication"] != false {
		t.Fatalf("party rename failed: %d %#v", resp.StatusCode, partyRes)
	}
	if ev := <-eventCh; ev != "settings_changed" {
		t.Fatalf("expected settings_changed event for party rename, got %q", ev)
	}

	// Client A changes party 1 passcode — invalidates ALL sessions & broadcasts auth_invalidated
	resp, _ = doJSON(t, clientA, http.MethodPut, ts.URL+"/api/settings/parties", map[string]any{
		"currentPasscode":   "elso1234",
		"party1Name":        "Első fél",
		"party1NewPasscode": "ujelso9999",
		"party2Enabled":     true,
		"party2Name":        "Partner fél",
	})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("party passcode change failed with status %d", resp.StatusCode)
	}

	select {
	case ev := <-eventCh:
		if ev != "auth_invalidated" {
			t.Fatalf("expected auth_invalidated event, got %q", ev)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("timed out waiting for auth_invalidated SSE event")
	}

	if respA, _ := doJSON(t, clientA, http.MethodGet, ts.URL+"/api/data", nil); respA.StatusCode != http.StatusUnauthorized {
		t.Fatalf("clientA must receive 401 after passcode change, got %d", respA.StatusCode)
	}
	if respB, _ := doJSON(t, clientB, http.MethodGet, ts.URL+"/api/data", nil); respB.StatusCode != http.StatusUnauthorized {
		t.Fatalf("clientB must receive 401 after passcode change, got %d", respB.StatusCode)
	}

	// Logged-out auth status still exposes the custom appName
	respStatus, statusData := doJSON(t, clientB, http.MethodGet, ts.URL+"/api/auth/status", nil)
	if respStatus.StatusCode != http.StatusOK || statusData["appName"] != "Közös lista 2026" {
		t.Fatalf("expected logged-out status to include updated appName, got %d %#v", respStatus.StatusCode, statusData)
	}
}

func TestConflictAttributionTrashAndCSVExport(t *testing.T) {
	ts, _ := newTestEnv(t)
	client1 := newClient(t)
	client2 := newClient(t)

	doJSON(t, client1, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{
		"appName":        "Közös nyilvántartás",
		"party1Name":     "1. fél",
		"party1Passcode": "elso1234",
		"party2Enabled":  true,
		"party2Name":     "2. fél",
		"party2Passcode": "masodik5678",
	})
	doJSON(t, client2, http.MethodPost, ts.URL+"/api/auth/login", map[string]any{"passcode": "masodik5678"})

	_, fNameRes := doJSON(t, client1, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name":     "Tétel neve",
		"type":     "text",
		"required": true,
	})
	fNameID := fNameRes["field"].(map[string]any)["id"].(string)

	_, fQtyRes := doJSON(t, client1, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name": "Mennyiség",
		"type": "number",
	})
	fQtyID := fQtyRes["field"].(map[string]any)["id"].(string)

	// Client 1 creates a row containing a formula-like prefix to test CSV neutralization
	resp, recRes := doJSON(t, client1, http.MethodPost, ts.URL+"/api/records", map[string]any{
		"values": map[string]any{
			fNameID: "=SUM(A1:A2)",
			fQtyID:  12.5,
		},
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create record failed: %d %#v", resp.StatusCode, recRes)
	}
	recMap := recRes["record"].(map[string]any)
	recID := recMap["id"].(string)
	origUpdatedAt := recMap["updatedAt"].(string)
	if recMap["createdBy"] != "1. fél" {
		t.Fatalf("expected createdBy '1. fél', got %#v", recMap["createdBy"])
	}

	// Client 2 updates with matching expectedUpdatedAt -> 200 OK
	resp, updRes := doJSON(t, client2, http.MethodPut, ts.URL+"/api/records/"+recID, map[string]any{
		"values": map[string]any{
			fNameID: "=SUM(A1:A2)",
			fQtyID:  20.25,
		},
		"expectedUpdatedAt": origUpdatedAt,
	})
	if resp.StatusCode != http.StatusOK || updRes["record"].(map[string]any)["updatedBy"] != "2. fél" {
		t.Fatalf("client2 update failed: %d %#v", resp.StatusCode, updRes)
	}

	// Client 1 saves using stale origUpdatedAt -> 409 CONFLICT with latestRecord
	resp, confRes := doJSON(t, client1, http.MethodPut, ts.URL+"/api/records/"+recID, map[string]any{
		"values": map[string]any{
			fNameID: "Régi mentés",
			fQtyID:  99,
		},
		"expectedUpdatedAt": origUpdatedAt,
	})
	if resp.StatusCode != http.StatusConflict || confRes["code"] != "CONFLICT" || confRes["latestRecord"] == nil {
		t.Fatalf("expected 409 CONFLICT with latestRecord, got %d %#v", resp.StatusCode, confRes)
	}

	// Export CSV check
	csvResp, err := client1.Get(ts.URL + "/api/export.csv")
	if err != nil {
		t.Fatalf("GET /api/export.csv failed: %v", err)
	}
	defer csvResp.Body.Close()
	rawCSV, err := io.ReadAll(csvResp.Body)
	if err != nil {
		t.Fatalf("read CSV failed: %v", err)
	}
	if csvResp.StatusCode != http.StatusOK || !bytes.HasPrefix(rawCSV, []byte{0xEF, 0xBB, 0xBF}) {
		t.Fatalf("expected 200 CSV with UTF-8 BOM, got %d", csvResp.StatusCode)
	}
	csvText := string(rawCSV[3:])
	if !strings.Contains(csvText, "Tétel neve;Mennyiség;Létrehozta;") {
		t.Fatalf("unexpected CSV header: %s", csvText)
	}
	if !strings.Contains(csvText, "'=SUM(A1:A2);20,25;1. fél;") {
		t.Fatalf("expected neutralized formula, decimal comma, and party attribution in CSV: %s", csvText)
	}

	// Soft-delete attributes DeletedBy and restores cleanly
	resp, delRes := doJSON(t, client2, http.MethodDelete, ts.URL+"/api/records/"+recID, nil)
	if resp.StatusCode != http.StatusOK || delRes["deleted"].(map[string]any)["deletedBy"] != "2. fél" {
		t.Fatalf("soft delete failed: %d %#v", resp.StatusCode, delRes)
	}
	resp, _ = doJSON(t, client1, http.MethodPost, ts.URL+"/api/trash/"+recID+"/restore", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("restore failed: %d", resp.StatusCode)
	}

	// Server info includes dailyBackupDir
	resp, infoRes := doJSON(t, client1, http.MethodGet, ts.URL+"/api/server-info", nil)
	if resp.StatusCode != http.StatusOK || infoRes["dailyBackupDir"] == "" {
		t.Fatalf("expected dailyBackupDir in server-info: %d %#v", resp.StatusCode, infoRes)
	}
}

func TestFieldOptionsEndpointAndJSONBackup(t *testing.T) {
	ts, _ := newTestEnv(t)
	client := newClient(t)

	doJSON(t, client, http.MethodPost, ts.URL+"/api/auth/setup", map[string]any{
		"appName":        "Folyamat Teszt",
		"party1Name":     "1. fél",
		"party1Passcode": "elso1234",
	})

	_, fTitleRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name":     "Megnevezés",
		"type":     "text",
		"required": true,
	})
	fTitleID := fTitleRes["field"].(map[string]any)["id"].(string)

	_, fStageRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/fields", map[string]any{
		"name":    "Állapot",
		"type":    "select",
		"options": []string{"Beérkezett", "Folyamatban", "Kész"},
	})
	fStageID := fStageRes["field"].(map[string]any)["id"].(string)

	_, recRes := doJSON(t, client, http.MethodPost, ts.URL+"/api/records", map[string]any{
		"values": map[string]any{
			fTitleID: "Teszt kártya",
			fStageID: "Folyamatban",
		},
	})
	recID := recRes["record"].(map[string]any)["id"].(string)

	// Rename option via HTTP API
	resp, optRes := doJSON(t, client, http.MethodPut, ts.URL+"/api/fields/"+fStageID+"/options", map[string]any{
		"options":   []string{"Beérkezett", "Munkában", "Kész"},
		"renameMap": map[string]string{"Folyamatban": "Munkában"},
	})
	if resp.StatusCode != http.StatusOK || optRes["migratedRecords"].(float64) != 1 {
		t.Fatalf("PUT options failed: %d %#v", resp.StatusCode, optRes)
	}

	_, dataRes := doJSON(t, client, http.MethodGet, ts.URL+"/api/data", nil)
	records := dataRes["records"].([]any)
	found := records[0].(map[string]any)
	if found["id"] != recID || found["values"].(map[string]any)[fStageID] != "Munkában" {
		t.Fatalf("expected migrated record value 'Munkában', got %#v", found)
	}

	// Verify /api/backup.json
	bResp, err := client.Get(ts.URL + "/api/backup.json")
	if err != nil {
		t.Fatalf("GET /api/backup.json failed: %v", err)
	}
	defer bResp.Body.Close()
	rawBackup, _ := io.ReadAll(bResp.Body)
	if bResp.StatusCode != http.StatusOK || !strings.Contains(bResp.Header.Get("Content-Type"), "application/json") {
		t.Fatalf("unexpected backup response: %d %s", bResp.StatusCode, bResp.Header.Get("Content-Type"))
	}
	text := string(rawBackup)
	if !strings.Contains(text, "Teszt kártya") || strings.Contains(text, "passcodeHash") || strings.Contains(text, "sessions") {
		t.Fatalf("invalid backup JSON payload: %s", text)
	}
}
