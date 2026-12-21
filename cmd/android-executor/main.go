package main

import (
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
)

func allowedAPKPath(raw string) (string, error) {
	cleaned := filepath.Clean(strings.TrimSpace(raw))
	if strings.ToLower(filepath.Ext(cleaned)) != ".apk" {
		return "", fmt.Errorf("only .apk files are allowed")
	}
	absPath, err := filepath.Abs(cleaned)
	if err != nil {
		return "", fmt.Errorf("invalid apk path")
	}
	baseDir := strings.TrimSpace(os.Getenv("APK_UPLOAD_DIR"))
	if baseDir == "" {
		baseDir = filepath.Join("uploads", "apks")
	}
	absBase, err := filepath.Abs(baseDir)
	if err != nil {
		return "", fmt.Errorf("invalid upload directory")
	}
	if !strings.HasPrefix(absPath, absBase+string(os.PathSeparator)) {
		return "", fmt.Errorf("apk path must be inside upload directory")
	}
	return absPath, nil
}

func runAAPT(apkPath string) (string, error) {
	if _, err := os.Stat(apkPath); err != nil {
		return "", fmt.Errorf("apk file not found: %s", apkPath)
	}

	cmd := exec.Command("aapt", "dump", "badging", apkPath)
	out, err := cmd.Output()
	if err != nil {
		return "", fmt.Errorf("aapt failed: %v", err)
	}

	return string(out), nil
}

func parsePackageFromAAAPT(output string) string {
	lines := strings.Split(output, "\n")
	for _, line := range lines {
		if strings.HasPrefix(line, "package:") {
			parts := strings.Fields(line)
			for _, part := range parts {
				if strings.HasPrefix(part, "name='") {
					pkg := strings.TrimPrefix(part, "name='")
					pkg = strings.TrimSuffix(pkg, "'")
					return pkg
				}
			}
		}
	}
	return ""
}

func parseActivityFromAAAPT(output string) string {
	lines := strings.Split(output, "\n")
	for _, line := range lines {
		if strings.HasPrefix(line, "launchable-activity:") {
			parts := strings.Fields(line)
			for _, part := range parts {
				if strings.HasPrefix(part, "name='") {
					activity := strings.TrimPrefix(part, "name='")
					activity = strings.TrimSuffix(activity, "'")
					return activity
				}
			}
		}
	}
	return ""
}

type AAAPTResponse struct {
	Package  string `json:"package"`
	Activity string `json:"activity"`
	Output   string `json:"output"`
	Success  bool   `json:"success"`
	Error    string `json:"error,omitempty"`
}

func handleAAAPT(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}

	apkPath, err := allowedAPKPath(r.URL.Query().Get("apk"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}

	output, err := runAAPT(apkPath)
	resp := AAAPTResponse{
		Output:  output,
		Success: err == nil,
	}

	if err != nil {
		resp.Error = err.Error()
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(http.StatusBadRequest)
		json.NewEncoder(w).Encode(resp)
		return
	}

	resp.Package = parsePackageFromAAAPT(output)
	resp.Activity = parseActivityFromAAAPT(output)

	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusOK)
	json.NewEncoder(w).Encode(resp)
}

func handleHealth(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "ok"})
}

func main() {
	http.HandleFunc("/health", handleHealth)
	http.HandleFunc("/aapt", handleAAAPT)

	addr := strings.TrimSpace(os.Getenv("EXECUTOR_ADDR"))
	if addr == "" {
		addr = "127.0.0.1:9090"
	}
	srv := &http.Server{
		Addr:              addr,
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	log.Printf("Android executor listening on %s\n", addr)
	log.Fatal(srv.ListenAndServe())
}
