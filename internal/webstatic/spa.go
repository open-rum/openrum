package webstatic

import (
	"io"
	"io/fs"
	"mime"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

const (
	assetsCacheControl  = "public, max-age=31536000, immutable"
	defaultCacheControl = "no-cache"
)

// Handler serves the built Console single-page application from a filesystem root.
// It mirrors the caching and security headers from deploy/images/nginx.conf while
// keeping unmatched API, SDK, ingest, and internal routes from falling back to index.html.
type Handler struct {
	root fs.FS
}

// NewHandler creates a static asset and SPA fallback handler backed by dir.
func NewHandler(dir string) *Handler {
	return NewHandlerFS(os.DirFS(dir))
}

// NewHandlerFS creates a static asset and SPA fallback handler backed by an fs.FS.
func NewHandlerFS(root fs.FS) *Handler {
	return &Handler{root: root}
}

func (h *Handler) ServeHTTP(writer http.ResponseWriter, request *http.Request) {
	if isReservedBackendPrefix(request.URL.Path) {
		http.NotFound(writer, request)
		return
	}

	setSecurityHeaders(writer.Header())

	if request.Method != http.MethodGet && request.Method != http.MethodHead {
		writer.Header().Set("Allow", "GET, HEAD")
		http.Error(writer, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}

	cleaned := path.Clean("/" + request.URL.Path)
	if cleaned == "/assets" || strings.HasPrefix(cleaned, "/assets/") {
		rel := strings.TrimPrefix(cleaned, "/")
		if !h.serveFile(writer, request, rel, assetsCacheControl) {
			http.NotFound(writer, request)
		}
		return
	}

	if cleaned != "/" {
		rel := strings.TrimPrefix(cleaned, "/")
		if h.serveFile(writer, request, rel, defaultCacheControl) {
			return
		}
		if h.serveFile(writer, request, path.Join(rel, "index.html"), defaultCacheControl) {
			return
		}
	}

	if !h.serveFile(writer, request, "index.html", defaultCacheControl) {
		http.NotFound(writer, request)
	}
}

func (h *Handler) serveFile(writer http.ResponseWriter, request *http.Request, name, cacheControl string) bool {
	if h.root == nil || name == "" || !fs.ValidPath(name) {
		return false
	}
	file, err := h.root.Open(name)
	if err != nil {
		return false
	}
	defer func() { _ = file.Close() }()

	info, err := file.Stat()
	if err != nil || info.IsDir() {
		return false
	}

	seeker, ok := file.(io.ReadSeeker)
	if !ok {
		data, readErr := io.ReadAll(file)
		if readErr != nil {
			return false
		}
		writer.Header().Set("Cache-Control", cacheControl)
		if contentType := mime.TypeByExtension(filepath.Ext(name)); contentType != "" {
			writer.Header().Set("Content-Type", contentType)
		}
		writer.WriteHeader(http.StatusOK)
		if request.Method != http.MethodHead {
			_, _ = writer.Write(data)
		}
		return true
	}

	writer.Header().Set("Cache-Control", cacheControl)
	http.ServeContent(writer, request, info.Name(), info.ModTime(), seeker)
	return true
}

func setSecurityHeaders(header http.Header) {
	header.Set("X-Content-Type-Options", "nosniff")
	header.Set("Referrer-Policy", "strict-origin-when-cross-origin")
	header.Set("X-Frame-Options", "DENY")
}

func isReservedBackendPrefix(urlPath string) bool {
	cleaned := path.Clean("/" + urlPath)
	for _, prefix := range []string{"/api", "/sdk", "/ingest", "/internal"} {
		if cleaned == prefix || strings.HasPrefix(cleaned, prefix+"/") {
			return true
		}
	}
	return false
}
