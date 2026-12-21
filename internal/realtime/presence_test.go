package realtime

import (
	"testing"
	"time"
)

func TestPresenceTrackerOnlineEditingAndExpiry(t *testing.T) {
	pt := NewPresenceTracker()
	pt.RegisterOnline(1, OnlineSession{SessionID: "s1", PartyID: "p1", PartyName: "1. fél", Role: "editor", DeviceCategory: "PC"})
	pt.RegisterOnline(2, OnlineSession{SessionID: "s1", PartyID: "p1", PartyName: "1. fél", Role: "editor", DeviceCategory: "PC"})
	pt.RegisterOnline(3, OnlineSession{SessionID: "s2", PartyID: "p2", PartyName: "2. fél", Role: "editor", DeviceCategory: "Telefon"})

	pt.SetEditing("s1", &EditingState{PartyID: "p1", PartyName: "1. fél", TargetType: "record", TargetID: "rec_1", TargetLabel: "Teszt"})
	snap := pt.Snapshot()
	if len(snap.Online) != 2 {
		t.Fatalf("expected 2 deduplicated online sessions, got %d", len(snap.Online))
	}
	if len(snap.Editing) != 1 || snap.Editing[0].TargetID != "rec_1" {
		t.Fatalf("unexpected editing state: %+v", snap.Editing)
	}

	// Disconnecting 1 of 2 tabs keeps editing alive.
	if had := pt.UnregisterOnline(1); had {
		t.Fatal("should not clear editing while second tab for s1 is still connected")
	}
	if len(pt.Snapshot().Editing) != 1 {
		t.Fatal("editing state cleared prematurely")
	}

	// Disconnecting the last tab clears editing.
	if had := pt.UnregisterOnline(2); !had {
		t.Fatal("expected UnregisterOnline to report editing cleared")
	}
	if len(pt.Snapshot().Editing) != 0 {
		t.Fatal("expected editing state cleared after last tab disconnected")
	}

	// Manual TTL expiry test.
	pt.SetEditing("s2", &EditingState{PartyID: "p2", PartyName: "2. fél", TargetType: "record", TargetID: "rec_2"})
	pt.mu.Lock()
	st := pt.editing["s2"]
	st.ExpiresAt = time.Now().UTC().Add(-time.Second)
	pt.editing["s2"] = st
	pt.mu.Unlock()
	if len(pt.Snapshot().Editing) != 0 {
		t.Fatal("expected expired editing entry to be pruned")
	}
}
