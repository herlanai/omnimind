package main

import (
	"context"
	"database/sql"
	"encoding/base64"
	"encoding/json"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/herlanai/omnigo"
	"github.com/herlanai/omnigo/omniweb"
	"github.com/herlanai/omnigo/omniwindow/clipboard"
)

type API struct {
	store         *Store
	desktop       *omnigo.Application
	sidebarOffset atomic.Int64
	transferMu    sync.Mutex
	transfers     map[string]*exportTransfer
	jobsMu        sync.Mutex
	jobs          map[DocumentKey]*agentJob
	jobWorkers    sync.WaitGroup
	openMu        sync.Mutex
	openFiles     []string
	openDialog    bool
	agentContext  context.Context
}

type endpoint struct {
	desktop func(*omnigo.Application) error
	preview func(*omniweb.Router) error
}

type result[T any] struct {
	Value T      `json:"value"`
	Error string `json:"error,omitempty"`
}

func method[In, Out any](name string, run func(context.Context, In) (Out, error)) endpoint {
	handler := func(ctx context.Context, in In) (result[Out], error) {
		value, err := run(ctx, in)
		reply := result[Out]{Value: value}
		if err != nil {
			reply.Error = err.Error()
		}
		return reply, nil
	}
	return endpoint{
		desktop: omnigo.Method(name, handler),
		preview: func(router *omniweb.Router) error { return omniweb.Bind(router, name, "", handler) },
	}
}

type workbench struct {
	Workspace
	AI            aiSettings `json:"ai"`
	Desktop       bool       `json:"desktop"`
	TopInset      float64    `json:"topInset"`
	SidebarOffset int64      `json:"sidebarOffset"`
}

type createRequest struct {
	Name    string `json:"name"`
	Project string `json:"project"`
	Kind    string `json:"kind"`
}

type saveRequest struct {
	DocumentKey
	Title  string  `json:"title"`
	Body   string  `json:"body"`
	Cover  string  `json:"cover"`
	Theme  string  `json:"theme"`
	Slides []Slide `json:"slides"`
}

type revisionRequest struct {
	DocumentKey
	Message string `json:"message"`
	Apply   bool   `json:"apply"`
}

type exportRequest struct {
	Name     string `json:"name"`
	Format   string `json:"format"`
	Content  string `json:"content"`
	Plain    string `json:"plain"`
	Transfer string `json:"transfer"`
}

func (a *API) endpoints() []endpoint {
	return []endpoint{
		method("studio.load", func(ctx context.Context, _ struct{}) (workbench, error) {
			w, err := a.store.loadWorkspace(false)
			result := workbench{Workspace: w, AI: a.store.aiSettings(), Desktop: a.desktop != nil}
			if a.desktop != nil {
				result.TopInset = 38
				result.SidebarOffset = a.sidebarOffset.Load()
				if titlebar, stateErr := a.desktop.TitleBarState(ctx); stateErr == nil {
					result.TopInset = titlebar.TopInset
				}
			}
			return result, err
		}),
		method("project.create", func(_ context.Context, in createRequest) (Project, error) {
			return a.store.createProject(in.Name)
		}),
		method("document.create", func(_ context.Context, in createRequest) (Document, error) {
			return a.store.createDocument(in.Project, in.Kind)
		}),
		method("document.save", a.saveDocument),
		method("document.delete", a.deleteDocument),
		method("document.messages", a.store.conversation),
		method("version.list", a.store.versions),
		method("version.get", a.store.getVersion),
		method("version.restore", a.store.restoreVersion),
		method("window.presentation", a.presentation),
		method("ai.configure", a.store.configureAI),
		method("browser.read", readWeb),
		method("browser.open", openWeb),
		method("agent.run", a.startAgent),
		method("agent.stop", a.stopAgent),
		method("revision.resolve", a.resolveRevision),
		method("export.stage", a.stageExport),
		method("media.import", a.importMedia),
		method("media.add", a.addMedia),
		method("media.list", a.store.listMedia),
		method("media.search", a.store.searchMedia),
		method("media.text", a.store.mediaText),
		method("media.delete", a.store.deleteMedia),
		method("markdown.open", a.openMarkdown),
		method("markdown.pending", a.pendingMarkdown),
		method("export.save", a.saveExport),
		method("export.copy", a.copyHTML),
	}
}

func (a *API) saveDocument(_ context.Context, in saveRequest) (string, error) {
	if len(in.Body) > 45000 || len([]rune(in.Title)) > 160 || len(in.Slides) > 40 {
		return "", errors.New("超出作品长度上限")
	}
	if !slices.Contains([]string{"editorial", "paper", "ink"}, in.Theme) {
		return "", errors.New("未知的版式")
	}
	if in.Cover != "" && in.Cover != "/editorial-cover.jpg" {
		return "", errors.New("未知的封面")
	}
	for _, page := range in.Slides {
		if err := checkSlideElements(page.Elements); err != nil {
			return "", err
		}
	}
	updated := now()
	err := a.store.edit(in.DocumentKey, func(d *Document) error {
		if d.Kind == "slides" && len(in.Slides) == 0 {
			return errors.New("至少保留一张幻灯片")
		}
		d.Title, d.Body, d.Theme, d.Cover, d.Slides, d.Updated = in.Title, in.Body, in.Theme, in.Cover, in.Slides, updated
		return nil
	})
	return updated, err
}

func (a *API) resolveRevision(_ context.Context, in revisionRequest) (Document, error) {
	var saved Document
	err := a.store.editVersion(in.DocumentKey, "ai", func(_ *sql.Tx, d *Document) error {
		i := slices.IndexFunc(d.Messages, func(m Message) bool { return m.ID == in.Message && m.Status == "pending" })
		if i < 0 {
			return errors.New("找不到待处理的修改")
		}
		m := &d.Messages[i]
		if !in.Apply {
			m.Status = "dismissed"
			saved = *d
			saved.Messages = []Message{*m}
			return nil
		}
		conflict := errors.New("原文已编辑，请重新生成修改建议")
		switch m.Target {
		case "selection":
			if strings.Count(d.Body, m.Base) != 1 {
				return conflict
			}
			d.Body = strings.Replace(d.Body, m.Base, m.Proposal, 1)
		case "article":
			if d.Body != m.Base {
				return conflict
			}
			d.Body = m.Proposal
		case "slide":
			if m.Slide < 0 || m.Slide >= len(d.Slides) {
				return conflict
			}
			slide := &d.Slides[m.Slide]
			if slide.Title+"\n"+slide.Body != m.Base {
				return conflict
			}
			slide.Title, slide.Body, _ = strings.Cut(strings.ReplaceAll(m.Proposal, "\r\n", "\n"), "\n")
			if err := checkSlide(*slide); err != nil {
				return err
			}
		case "deck":
			if deckMarkdown(d.Slides) != m.Base {
				return conflict
			}
			pages, err := parseDeck(m.Proposal, d.Slides)
			if err != nil {
				return err
			}
			d.Slides = pages
		default:
			return errors.New("未知的修改位置")
		}
		if len(d.Body) > 45000 {
			return errors.New("应用修改后文章超出长度上限，请缩小修改范围")
		}
		m.Status, d.Updated = "applied", now()
		saved = *d
		saved.Messages = []Message{*m}
		return nil
	})
	return saved, err
}

func (a *API) saveExport(ctx context.Context, in exportRequest) (bool, error) {
	if a.desktop == nil {
		return false, errors.New("文件对话框只在桌面端可用")
	}
	if err := a.unstageExport(&in); err != nil {
		return false, err
	}
	if !slices.Contains([]string{"md", "html", "pptx"}, in.Format) {
		return false, errors.New("未知的导出格式")
	}
	data := []byte(in.Content)
	if in.Format == "pptx" {
		var err error
		data, err = base64.StdEncoding.DecodeString(in.Content)
		if err != nil {
			return false, errors.New("演示文稿编码错误")
		}
	}
	name := strings.TrimSpace(strings.Map(func(r rune) rune {
		if r < 32 || strings.ContainsRune("/\\:*?\"<>|", r) {
			return '-'
		}
		return r
	}, in.Name))
	if name == "" {
		name = "omnimind"
	}
	if runes := []rune(name); len(runes) > 60 {
		name = string(runes[:60])
	}
	downloads, err := a.desktop.Path(omnigo.PathDownloads)
	if err != nil {
		return false, err
	}
	result, err := a.desktop.SaveDialog(ctx, omnigo.FileDialogOptions{
		Title: "导出作品", DefaultPath: filepath.Join(downloads, name+"."+in.Format),
		Filters: []omnigo.FileFilter{{Extensions: []string{in.Format}}}, CreateDirectories: true,
	})
	if err != nil || result.Canceled {
		return false, err
	}
	if len(result.Paths) != 1 {
		return false, errors.New("未选定导出位置")
	}
	if err := writeAtomic(result.Paths[0], data); err != nil {
		return false, err
	}
	return true, nil
}

func (a *API) copyHTML(ctx context.Context, in exportRequest) (bool, error) {
	if a.desktop == nil {
		return false, errors.New("原生剪贴板只在桌面端可用")
	}
	if err := a.unstageExport(&in); err != nil {
		return false, err
	}
	data, err := clipboard.New(clipboard.Item{
		{Format: clipboard.HTML, Bytes: []byte(in.Content)},
		{Format: clipboard.Text, Bytes: []byte(in.Plain)},
	})
	if err != nil {
		return false, err
	}
	completed, err := a.desktop.Dispatch(ctx, func() error {
		board, err := clipboard.Open(clipboard.Options{})
		if err != nil {
			return err
		}
		defer board.Close()
		return board.Write(ctx, data, nil)
	})
	if err != nil {
		return false, err
	}
	err = <-completed
	return err == nil, err
}

type presentationRequest struct {
	Enabled bool `json:"enabled"`
}

func (a *API) presentation(ctx context.Context, in presentationRequest) (bool, error) {
	if a.desktop == nil {
		return false, nil
	}
	var changed bool
	done, err := a.desktop.Dispatch(ctx, func() error {
		var actionErr error
		changed, actionErr = setPresentationFullscreen(in.Enabled)
		return actionErr
	})
	if err != nil {
		return false, err
	}
	err = <-done
	return changed, err
}

// A dialog may close while its run is still starting. Scope its watch and
// cancel calls to that run, even when a subsequent run targets the same work.
type agentJobKey struct {
	DocumentKey
	RequestID string `json:"requestID,omitempty"`
}

type agentJob struct {
	requestID string
	cancel    context.CancelFunc
	progress  strings.Builder
	changed   chan struct{}
	result    agentResult
	finished  time.Time
}

type agentResult struct {
	Done  bool       `json:"done"`
	Reply AgentReply `json:"reply"`
	Error string     `json:"error,omitempty"`
}

func (a *API) startAgent(requestCtx context.Context, input AgentRequest) (bool, error) {
	if input.Transfer != "" {
		var staged AgentRequest
		if err := a.takeTransfer(input.Transfer, &staged); err != nil {
			return false, err
		}
		input = staged
	}
	a.jobsMu.Lock()
	defer a.jobsMu.Unlock()
	active := 0
	for key, job := range a.jobs {
		if job.finished.IsZero() {
			active++
		} else if time.Since(job.finished) > 5*time.Minute {
			delete(a.jobs, key)
		}
	}
	if job := a.jobs[input.DocumentKey]; job != nil && job.finished.IsZero() {
		return false, errors.New("当前作品的智能体正在生成")
	}
	if active >= 4 {
		return false, errors.New("智能体任务较多，请稍后重试")
	}
	// A queued request may arrive just after deletion. Check while holding the
	// same lock used to delete the document and forget its cached result.
	db, err := a.store.database()
	if err != nil {
		return false, err
	}
	var exists bool
	if err := db.QueryRowContext(requestCtx, "SELECT EXISTS(SELECT 1 FROM documents WHERE project_id=? AND id=?)", input.Project, input.ID).Scan(&exists); err != nil {
		return false, err
	}
	if !exists {
		return false, errors.New("找不到作品")
	}
	ctx, cancel := context.WithCancel(a.agentContext)
	job := &agentJob{requestID: input.RequestID, cancel: cancel, changed: make(chan struct{})}
	if a.jobs == nil {
		a.jobs = make(map[DocumentKey]*agentJob)
	}
	a.jobs[input.DocumentKey] = job
	a.jobWorkers.Add(1)
	// The native HTTP server has a shorter write timeout than model requests.
	// Run OmniX under the application's lifetime and report progress separately.
	go func() {
		defer a.jobWorkers.Done()
		defer cancel()
		reply, err := a.store.runAgent(ctx, input, func(update agentUpdate) {
			a.jobsMu.Lock()
			defer a.jobsMu.Unlock()
			if update.Replace {
				job.progress.Reset()
			}
			job.progress.WriteString(update.Text)
			close(job.changed)
			job.changed = make(chan struct{})
		})
		a.jobsMu.Lock()
		defer a.jobsMu.Unlock()
		job.result = agentResult{Done: true, Reply: reply}
		if err != nil {
			job.result.Error = err.Error()
		}
		job.finished = time.Now()
		close(job.changed)
	}()
	return true, nil
}

// watchAgent replays the current text on connection, then pushes arriving
// deltas. Heartbeats preserve the stream while the model is still thinking.
func (a *API) watchAgent(ctx context.Context, key agentJobKey, out *omniweb.Channel[agentUpdate]) (agentResult, error) {
	a.jobsMu.Lock()
	job := a.jobs[key.DocumentKey]
	a.jobsMu.Unlock()
	if job == nil || job.requestID != key.RequestID {
		return agentResult{Done: true, Error: "找不到智能体任务"}, nil
	}
	ticker := time.NewTicker(4 * time.Second)
	defer ticker.Stop()
	var previous string
	initial := true
	for {
		a.jobsMu.Lock()
		current, result, changed := job.progress.String(), job.result, job.changed
		a.jobsMu.Unlock()
		if initial || current != previous {
			update := agentUpdate{Text: current, Replace: true}
			if !initial && strings.HasPrefix(current, previous) {
				update = agentUpdate{Text: current[len(previous):]}
			}
			if err := out.Send(update); err != nil {
				return agentResult{}, err
			}
			previous, initial = current, false
		}
		if result.Done {
			return result, nil
		}
		select {
		case <-ctx.Done():
			return agentResult{}, ctx.Err()
		case <-changed:
		case <-ticker.C:
			if err := out.Send(agentUpdate{}); err != nil {
				return agentResult{}, err
			}
		}
	}
}

func (a *API) stopAgent(_ context.Context, key agentJobKey) (bool, error) {
	a.jobsMu.Lock()
	defer a.jobsMu.Unlock()
	if job := a.jobs[key.DocumentKey]; job != nil && job.requestID == key.RequestID && job.finished.IsZero() {
		job.cancel()
		return true, nil
	}
	return false, nil
}

type exportChunk struct {
	Transfer string `json:"transfer"`
	Offset   int    `json:"offset"`
	Content  string `json:"content"`
}

type exportTransfer struct {
	updated time.Time
	data    []byte
}

// OmniWeb bounds each call. Larger exports are staged in bounded chunks so the
// native Save sheet and clipboard work for the entire supported document range.
func (a *API) stageExport(_ context.Context, in exportChunk) (bool, error) {
	chunk, err := base64.StdEncoding.DecodeString(in.Content)
	if err != nil || len(chunk) == 0 || len(chunk) > 40000 || len(in.Transfer) != 36 {
		return false, errors.New("无效的导出分块")
	}
	a.transferMu.Lock()
	defer a.transferMu.Unlock()
	if a.transfers == nil {
		a.transfers = make(map[string]*exportTransfer)
	}
	for id, transfer := range a.transfers {
		if time.Since(transfer.updated) > 2*time.Minute {
			delete(a.transfers, id)
		}
	}
	transfer := a.transfers[in.Transfer]
	if transfer == nil {
		if len(a.transfers) >= 4 || in.Offset != 0 {
			return false, errors.New("导出暂时不可用，请重试")
		}
		transfer = &exportTransfer{}
		a.transfers[in.Transfer] = transfer
	}
	if in.Offset != len(transfer.data) || len(transfer.data)+len(chunk) > 48<<20 {
		delete(a.transfers, in.Transfer)
		return false, errors.New("导出文件过大或传输中断")
	}
	transfer.updated = time.Now()
	transfer.data = append(transfer.data, chunk...)
	return true, nil
}

func (a *API) unstageExport(in *exportRequest) error {
	if in.Transfer == "" {
		return nil
	}
	return a.takeTransfer(in.Transfer, in)
}

func (a *API) takeTransfer(id string, target any) error {
	a.transferMu.Lock()
	transfer := a.transfers[id]
	delete(a.transfers, id)
	a.transferMu.Unlock()
	if transfer == nil || time.Since(transfer.updated) > 2*time.Minute {
		return errors.New("导出内容已过期，请重试")
	}
	if err := json.Unmarshal(transfer.data, target); err != nil {
		return errors.New("导出内容不完整，请重试")
	}
	return nil
}
