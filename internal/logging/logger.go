package logging

import (
	"bufio"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

const logFileName = "webdb.log"

// LogEntry represents one structured JSONL log record.
type LogEntry struct {
	TimestampUTC   string         `json:"timestampUtc"`
	TimestampLocal string         `json:"timestampLocal"`
	Level          string         `json:"level"`
	RequestID      string         `json:"requestId,omitempty"`
	Method         string         `json:"method,omitempty"`
	Path           string         `json:"path,omitempty"`
	Status         int            `json:"status,omitempty"`
	DurationMs     int64          `json:"durationMs,omitempty"`
	PartyID        string         `json:"partyId,omitempty"`
	PartyName      string         `json:"partyName,omitempty"`
	Role           string         `json:"role,omitempty"`
	ClientIP       string         `json:"clientIp,omitempty"`
	DeviceType     string         `json:"deviceType,omitempty"`
	UserAgent      string         `json:"userAgent,omitempty"`
	Action         string         `json:"action,omitempty"`
	TargetID       string         `json:"targetId,omitempty"`
	Message        string         `json:"message"`
	Error          string         `json:"error,omitempty"`
	Extra          map[string]any `json:"extra,omitempty"`
}

// Logger writes structured JSONL logs with retention and size pruning.
type Logger struct {
	mu            sync.Mutex
	logDir        string
	logPath       string
	retentionDays int
	maxMB         int
	verbose       bool
	writeCounter  int
}

// New creates a new structured logger writing into logDir/webdb.log.
func New(logDir string, retentionDays, maxMB int, verbose bool) (*Logger, error) {
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return nil, err
	}
	l := &Logger{
		logDir:  logDir,
		logPath: filepath.Join(logDir, logFileName),
	}
	l.UpdateSettings(retentionDays, maxMB, verbose)
	l.mu.Lock()
	l.pruneLocked(time.Now().UTC())
	l.mu.Unlock()
	return l, nil
}

// UpdateSettings updates retention, max size, and verbosity dynamically.
func (l *Logger) UpdateSettings(retentionDays, maxMB int, verbose bool) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if retentionDays < 1 {
		retentionDays = 30
	}
	if maxMB < 1 {
		maxMB = 20
	}
	l.retentionDays = retentionDays
	l.maxMB = maxMB
	l.verbose = verbose
}

// LogDir returns the directory holding log files.
func (l *Logger) LogDir() string {
	return l.logDir
}

// LogPath returns the primary webdb.log path.
func (l *Logger) LogPath() string {
	return l.logPath
}

// NewRequestID generates a random correlation ID for requests.
func NewRequestID() string {
	var b [6]byte
	if _, err := rand.Read(b[:]); err != nil {
		return fmt.Sprintf("req_%d", time.Now().UnixNano())
	}
	return "req_" + hex.EncodeToString(b[:])
}

// DetectDevice classifies the caller's device category and OS/browser label.
func DetectDevice(userAgent, chMobile string) (category string, detail string) {
	ua := strings.ToLower(userAgent)
	isTablet := strings.Contains(ua, "ipad") ||
		(strings.Contains(ua, "android") && !strings.Contains(ua, "mobile")) ||
		strings.Contains(ua, "tablet")
	isPhone := strings.TrimSpace(chMobile) == "?1" ||
		strings.Contains(ua, "iphone") ||
		strings.Contains(ua, "ipod") ||
		(strings.Contains(ua, "android") && strings.Contains(ua, "mobile")) ||
		strings.Contains(ua, "windows phone") ||
		strings.Contains(ua, "mobile")

	switch {
	case isTablet:
		category = "Tablet"
	case isPhone:
		category = "Telefon"
	case strings.Contains(ua, "windows") || strings.Contains(ua, "macintosh") || strings.Contains(ua, "mac os x") || strings.Contains(ua, "linux") || strings.Contains(ua, "cros") || strings.Contains(ua, "x11"):
		category = "PC"
	default:
		category = "Egyéb"
	}

	osLabel := "Ismeretlen rendszer"
	switch {
	case strings.Contains(ua, "windows"):
		osLabel = "Windows"
	case strings.Contains(ua, "iphone") || strings.Contains(ua, "ipad") || strings.Contains(ua, "ipod"):
		osLabel = "iOS"
	case strings.Contains(ua, "android"):
		osLabel = "Android"
	case strings.Contains(ua, "mac os x") || strings.Contains(ua, "macintosh"):
		osLabel = "macOS"
	case strings.Contains(ua, "cros"):
		osLabel = "ChromeOS"
	case strings.Contains(ua, "linux"):
		osLabel = "Linux"
	}

	browser := ""
	switch {
	case strings.Contains(ua, "edg/") || strings.Contains(ua, "edge/"):
		browser = "Edge"
	case strings.Contains(ua, "opr/") || strings.Contains(ua, "opera"):
		browser = "Opera"
	case strings.Contains(ua, "firefox/") || strings.Contains(ua, "fxios"):
		browser = "Firefox"
	case strings.Contains(ua, "chrome/") || strings.Contains(ua, "crios"):
		browser = "Chrome"
	case strings.Contains(ua, "safari/"):
		browser = "Safari"
	}

	if osLabel == "Ismeretlen rendszer" && browser == "" {
		if strings.TrimSpace(userAgent) == "" {
			return category, "Ismeretlen eszköz"
		}
		return category, "Böngésző"
	}
	if browser == "" {
		return category, osLabel
	}
	if osLabel == "Ismeretlen rendszer" {
		return category, browser
	}
	return category, osLabel + " · " + browser
}

// Log appends a structured JSONL entry, enforcing verbosity filtering and pruning.
func (l *Logger) Log(entry LogEntry) {
	if l == nil {
		return
	}
	now := time.Now()
	if entry.Level == "" {
		entry.Level = "info"
	} else {
		entry.Level = strings.ToLower(strings.TrimSpace(entry.Level))
	}
	if entry.TimestampUTC == "" {
		entry.TimestampUTC = now.UTC().Format(time.RFC3339Nano)
	}
	if entry.TimestampLocal == "" {
		entry.TimestampLocal = now.Local().Format(time.RFC3339)
	}

	l.mu.Lock()
	defer l.mu.Unlock()

	if !l.verbose && entry.Level == "info" && entry.Action == "http_read" {
		return
	}

	if err := os.MkdirAll(l.logDir, 0o755); err != nil {
		return
	}
	line, err := json.Marshal(entry)
	if err != nil {
		return
	}
	f, err := os.OpenFile(l.logPath, os.O_CREATE|os.O_WRONLY|os.O_APPEND, 0o600)
	if err != nil {
		return
	}
	_, _ = f.Write(append(line, '\n'))
	_ = f.Close()

	l.writeCounter++
	if l.writeCounter%50 == 0 {
		l.pruneLocked(now.UTC())
	} else if fi, err := os.Stat(l.logPath); err == nil && fi.Size() > int64(l.maxMB)*1024*1024 {
		l.pruneLocked(now.UTC())
	}
}

// PruneNow runs age and size pruning immediately.
func (l *Logger) PruneNow() {
	if l == nil {
		return
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	l.pruneLocked(time.Now().UTC())
}

func (l *Logger) pruneLocked(nowUTC time.Time) {
	maxBytes := int64(l.maxMB) * 1024 * 1024
	cutoff := nowUTC.AddDate(0, 0, -l.retentionDays)

	data, err := os.ReadFile(l.logPath)
	if err != nil {
		return
	}
	rawLines := strings.Split(string(data), "\n")
	kept := make([][]byte, 0, len(rawLines))
	var totalBytes int64
	changed := false

	for _, raw := range rawLines {
		raw = strings.TrimSpace(raw)
		if raw == "" {
			continue
		}
		var meta struct {
			TimestampUTC string `json:"timestampUtc"`
		}
		if err := json.Unmarshal([]byte(raw), &meta); err == nil && meta.TimestampUTC != "" {
			if ts, err := time.Parse(time.RFC3339Nano, meta.TimestampUTC); err == nil && ts.Before(cutoff) {
				changed = true
				continue
			}
		}
		b := append([]byte(raw), '\n')
		kept = append(kept, b)
		totalBytes += int64(len(b))
	}

	// Trim oldest entries first when exceeding maxBytes.
	startIdx := 0
	for startIdx < len(kept) && totalBytes > maxBytes {
		totalBytes -= int64(len(kept[startIdx]))
		startIdx++
		changed = true
	}

	if !changed {
		return
	}

	tmp, err := os.CreateTemp(l.logDir, ".webdb_log_*.tmp")
	if err != nil {
		return
	}
	tmpPath := tmp.Name()
	for _, b := range kept[startIdx:] {
		if _, err := tmp.Write(b); err != nil {
			_ = tmp.Close()
			_ = os.Remove(tmpPath)
			return
		}
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpPath)
		return
	}
	_ = os.Rename(tmpPath, l.logPath)
}

// Query returns matching log entries newest-first and the current primary log size in bytes.
func (l *Logger) Query(level, party, search string, limit int) ([]LogEntry, int64, error) {
	if l == nil {
		return []LogEntry{}, 0, nil
	}
	l.mu.Lock()
	defer l.mu.Unlock()

	if limit <= 0 || limit > 2000 {
		limit = 200
	}
	levelFilter := strings.ToLower(strings.TrimSpace(level))
	partyFilter := strings.ToLower(strings.TrimSpace(party))
	searchFilter := strings.ToLower(strings.TrimSpace(search))

	var fileSize int64
	if fi, err := os.Stat(l.logPath); err == nil {
		fileSize = fi.Size()
	} else if os.IsNotExist(err) {
		return []LogEntry{}, 0, nil
	} else {
		return nil, 0, err
	}

	f, err := os.Open(l.logPath)
	if err != nil {
		return nil, 0, err
	}
	defer f.Close()

	var all []LogEntry
	scanner := bufio.NewScanner(f)
	scanner.Buffer(make([]byte, 0, 64*1024), 4*1024*1024)
	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" {
			continue
		}
		var e LogEntry
		if err := json.Unmarshal([]byte(line), &e); err != nil {
			continue
		}
		if levelFilter != "" && strings.ToLower(e.Level) != levelFilter {
			continue
		}
		if partyFilter != "" {
			if !strings.Contains(strings.ToLower(e.PartyName), partyFilter) && !strings.Contains(strings.ToLower(e.PartyID), partyFilter) {
				continue
			}
		}
		if searchFilter != "" && !strings.Contains(strings.ToLower(line), searchFilter) {
			continue
		}
		all = append(all, e)
	}
	if err := scanner.Err(); err != nil {
		return nil, fileSize, err
	}

	// Reverse for newest-first order.
	result := make([]LogEntry, 0, min(limit, len(all)))
	for i := len(all) - 1; i >= 0 && len(result) < limit; i-- {
		result = append(result, all[i])
	}
	return result, fileSize, nil
}

// WriteCrashReport persists a verbose crash/error report to logDir and returns its path and contents.
func WriteCrashReport(logDir, title string, details map[string]any) (filePath string, reportText string, err error) {
	if err := os.MkdirAll(logDir, 0o755); err != nil {
		return "", "", err
	}
	now := time.Now()
	name := fmt.Sprintf("hiba_%s.log", now.Format("2006-01-02_15-04-05"))
	filePath = filepath.Join(logDir, name)

	var b strings.Builder
	b.WriteString("============================================================\n")
	b.WriteString("  WebDB Hibanapló\n")
	b.WriteString("============================================================\n")
	fmt.Fprintf(&b, "Cím:              %s\n", title)
	fmt.Fprintf(&b, "Idő (UTC):        %s\n", now.UTC().Format(time.RFC3339Nano))
	fmt.Fprintf(&b, "Idő (helyi):      %s\n", now.Local().Format(time.RFC3339))

	if len(details) > 0 {
		keys := make([]string, 0, len(details))
		for k := range details {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		b.WriteString("------------------------------------------------------------\n")
		for _, k := range keys {
			fmt.Fprintf(&b, "%s: %v\n", k, details[k])
		}
	}
	b.WriteString("============================================================\n")
	reportText = b.String()

	if err := os.WriteFile(filePath, []byte(reportText), 0o600); err != nil {
		return "", reportText, err
	}
	return filePath, reportText, nil
}
