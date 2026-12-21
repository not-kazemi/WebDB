package updater

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"time"

	"webdb/internal/version"
)

const (
	defaultAPIBaseURL = "https://api.github.com"
	maxDownloadBytes  = 80 << 20 // 80 MB
	minExeSizeBytes   = 64 << 10 // 64 KB
)

// Status describes the latest release check result.
type Status struct {
	CurrentVersion  string `json:"currentVersion"`
	LatestVersion   string `json:"latestVersion"`
	UpdateAvailable bool   `json:"updateAvailable"`
	IsNewest        bool   `json:"isNewest"`
	ReleaseURL      string `json:"releaseUrl"`
	DownloadURL     string `json:"downloadUrl"`
	ReleaseNotes    string `json:"releaseNotes"`
	PublishedAt     string `json:"publishedAt"`
	CheckedAt       string `json:"checkedAt"`
	CheckError      string `json:"checkError,omitempty"`
	CanAutoUpdate   bool   `json:"canAutoUpdate"`
}

// Manager checks GitHub releases and stages/swaps WebDB binaries safely.
type Manager struct {
	mu             sync.RWMutex
	currentVersion string
	apiBaseURL     string
	httpClient     *http.Client
	cached         Status
}

// NewManager constructs an update manager for the given current version.
func NewManager(currentVersion string) *Manager {
	if strings.TrimSpace(currentVersion) == "" {
		currentVersion = version.Version
	}
	return &Manager{
		currentVersion: currentVersion,
		apiBaseURL:     defaultAPIBaseURL,
		httpClient: &http.Client{
			Timeout: 8 * time.Second,
		},
		cached: Status{
			CurrentVersion: currentVersion,
			CanAutoUpdate:  runtime.GOOS == "windows",
		},
	}
}

// SetAPIBaseURL overrides the GitHub API base URL (used in tests).
func (m *Manager) SetAPIBaseURL(base string) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.apiBaseURL = strings.TrimRight(base, "/")
}

// Cached returns the most recently cached update status.
func (m *Manager) Cached() Status {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.cached
}

type githubRelease struct {
	TagName     string `json:"tag_name"`
	Name        string `json:"name"`
	Body        string `json:"body"`
	HTMLURL     string `json:"html_url"`
	PublishedAt string `json:"published_at"`
	Assets      []struct {
		Name               string `json:"name"`
		BrowserDownloadURL string `json:"browser_download_url"`
	} `json:"assets"`
}

// CheckNow queries GitHub releases/latest and updates the cached status.
func (m *Manager) CheckNow(ctx context.Context) Status {
	m.mu.RLock()
	base := m.apiBaseURL
	curVer := m.currentVersion
	client := m.httpClient
	m.mu.RUnlock()

	status := Status{
		CurrentVersion: curVer,
		CheckedAt:      time.Now().UTC().Format(time.RFC3339),
		CanAutoUpdate:  runtime.GOOS == "windows",
	}

	url := fmt.Sprintf("%s/repos/%s/%s/releases/latest", base, version.RepoOwner, version.RepoName)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		status.CheckError = fmt.Sprintf("Nem sikerült összeállítani a frissítés-ellenőrzési kérést: %v", err)
		m.storeCached(status)
		return status
	}
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "WebDB/"+curVer)

	resp, err := client.Do(req)
	if err != nil {
		status.CheckError = "Nem sikerült elérni a frissítési szervert (nincs internetkapcsolat vagy időtúllépés)."
		m.storeCached(status)
		return status
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		status.CheckError = fmt.Sprintf("A frissítési szerver hibát jelzett (HTTP %d).", resp.StatusCode)
		m.storeCached(status)
		return status
	}

	body, err := io.ReadAll(io.LimitReader(resp.Body, 2<<20))
	if err != nil {
		status.CheckError = "Nem sikerült beolvasni a frissítési adatokat."
		m.storeCached(status)
		return status
	}

	var rel githubRelease
	if err := json.Unmarshal(body, &rel); err != nil {
		status.CheckError = "Érvénytelen válasz érkezett a frissítési szervertől."
		m.storeCached(status)
		return status
	}

	latest := strings.TrimSpace(rel.TagName)
	if latest == "" {
		latest = strings.TrimSpace(rel.Name)
	}
	status.LatestVersion = latest
	status.ReleaseURL = rel.HTMLURL
	status.ReleaseNotes = rel.Body
	status.PublishedAt = rel.PublishedAt

	downloadURL := ""
	for _, a := range rel.Assets {
		if strings.HasSuffix(strings.ToLower(a.Name), ".exe") && a.BrowserDownloadURL != "" {
			downloadURL = a.BrowserDownloadURL
			break
		}
	}
	if downloadURL == "" && latest != "" {
		downloadURL = fmt.Sprintf("https://github.com/%s/%s/raw/%s/dist/WebDB.exe", version.RepoOwner, version.RepoName, latest)
	}
	status.DownloadURL = downloadURL

	if latest != "" {
		cmp := version.CompareSemver(curVer, latest)
		status.UpdateAvailable = cmp < 0
		status.IsNewest = cmp >= 0
	}

	m.storeCached(status)
	return status
}

func (m *Manager) storeCached(s Status) {
	m.mu.Lock()
	m.cached = s
	m.mu.Unlock()
}

// DownloadAndStage streams downloadURL into targetExePath+".new" and validates PE header for .exe targets.
func (m *Manager) DownloadAndStage(ctx context.Context, downloadURL, targetExePath string) (string, error) {
	if strings.TrimSpace(downloadURL) == "" {
		return "", errors.New("hiányzik a letöltési URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, downloadURL, nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("User-Agent", "WebDB/"+m.currentVersion)

	dlClient := &http.Client{Timeout: 2 * time.Minute}
	resp, err := dlClient.Do(req)
	if err != nil {
		return "", fmt.Errorf("nem sikerült letölteni a frissítést: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("a letöltés sikertelen (HTTP %d)", resp.StatusCode)
	}

	stagedPath := targetExePath + ".new"
	if err := os.MkdirAll(filepath.Dir(stagedPath), 0o755); err != nil {
		return "", err
	}
	out, err := os.OpenFile(stagedPath, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o755)
	if err != nil {
		return "", err
	}
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(stagedPath)
		}
	}()

	written, err := io.Copy(out, io.LimitReader(resp.Body, maxDownloadBytes+1))
	if err != nil {
		_ = out.Close()
		return "", fmt.Errorf("hiba a letöltés írásakor: %w", err)
	}
	if written > maxDownloadBytes {
		_ = out.Close()
		return "", errors.New("a letöltött fájl túl nagy")
	}
	if err := out.Sync(); err != nil {
		_ = out.Close()
		return "", err
	}
	if err := out.Close(); err != nil {
		return "", err
	}

	if strings.HasSuffix(strings.ToLower(targetExePath), ".exe") {
		if written < minExeSizeBytes {
			return "", fmt.Errorf("a letöltött programfájl túl kicsi (%d bájt)", written)
		}
		f, err := os.Open(stagedPath)
		if err != nil {
			return "", err
		}
		var header [2]byte
		_, err = io.ReadFull(f, header[:])
		_ = f.Close()
		if err != nil || header[0] != 'M' || header[1] != 'Z' {
			return "", errors.New("a letöltött fájl nem érvényes Windows futtatható fájl (MZ fejléc hiányzik)")
		}
	}

	cleanup = false
	return stagedPath, nil
}

// SwapBinary moves currentExePath to .old and promotes stagedPath into place, rolling back on failure.
func SwapBinary(currentExePath, stagedPath string) error {
	oldPath := currentExePath + ".old"
	_ = os.Remove(oldPath)

	if err := os.Rename(currentExePath, oldPath); err != nil {
		return fmt.Errorf("nem sikerült félretenni a régi programfájlt: %w", err)
	}
	if err := os.Rename(stagedPath, currentExePath); err != nil {
		_ = os.Rename(oldPath, currentExePath)
		return fmt.Errorf("nem sikerült aktiválni az új programfájlt: %w", err)
	}
	return nil
}

// CleanupOldBinary removes any leftover .old binary from a prior update.
func CleanupOldBinary(currentExePath string) {
	if currentExePath == "" {
		return
	}
	_ = os.Remove(currentExePath + ".old")
}
