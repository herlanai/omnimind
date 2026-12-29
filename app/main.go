package main

import (
	"context"
	"embed"
	"flag"
	"io/fs"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/herlanai/omnigo"
	"github.com/herlanai/omnigo/omniweb"
)

// Include Vite chunks such as __vite-browser-external-*.js used by PPT export.
//
//go:embed all:web
var bundle embed.FS

func main() {
	preview := flag.Bool("preview", false, "serve a local browser preview")
	data := flag.String("data", "", "override workspace storage directory")
	flag.Parse()
	if err := run(*preview, *data); err != nil {
		log.Fatal(err)
	}
}

func run(preview bool, root string) error {
	assets, err := fs.Sub(bundle, "web")
	if err != nil {
		return err
	}
	if root == "" {
		config, err := os.UserConfigDir()
		if err != nil {
			return err
		}
		name := "omnimind"
		if preview {
			name += " Preview"
		}
		root = filepath.Join(config, name)
		legacy := filepath.Join(config, strings.Replace(name, "omnimind", "OmniMind", 1))
		if _, err := os.Stat(root); os.IsNotExist(err) {
			if _, err := os.Stat(legacy); err == nil {
				root = legacy
			}
		}
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return err
	}
	assets = generatedAssets{FS: assets, root: root}
	agentContext, stopAgents := context.WithCancel(context.Background())
	api := &API{store: &Store{root: root, mediaWake: make(chan struct{}, 1)}, agentContext: agentContext}
	api.jobWorkers.Go(func() { api.store.runMediaIndex(agentContext) })
	for _, path := range flag.Args() {
		if absolute, err := filepath.Abs(path); err == nil {
			api.queueMarkdown(absolute)
		}
	}
	defer api.store.close()
	defer func() {
		stopAgents()
		api.jobWorkers.Wait()
	}()
	streams := omniweb.NewStreams(8)
	if err := omniweb.BindStream(streams, "agent.watch", "", api.watchAgent); err != nil {
		return err
	}
	if preview {
		return servePreview(assets, api.endpoints(), streams)
	}
	detachChrome := func() {}
	defer func() { detachChrome() }()
	app, err := omnigo.New(omnigo.Options{
		Name: "omnimind", Assets: assets, Streams: streams,
		OnOpenFile: api.queueMarkdown,
		OnReady: func(*omnigo.Application) {
			offset, detach := installWindowChrome()
			api.sidebarOffset.Store(int64(offset))
			detachChrome = detach
		},
		Window: &omnigo.WindowOptions{
			Title: "omnimind", Width: 1440, Height: 940, MinWidth: 850, MinHeight: 620,
			TitleBarStyle:        omnigo.TitleBarHiddenInset,
			TrafficLightPosition: &omnigo.Point{X: 12, Y: trafficLightTop},
		},
		SingleInstance: &omnigo.SingleInstanceOptions{ID: "com.herlanai.omnimind", Directory: root, OnLaunch: func(launch omnigo.Launch) error {
			for _, arg := range launch.Args {
				if strings.HasPrefix(arg, "-") || !isMarkdown(arg) {
					continue
				}
				if !filepath.IsAbs(arg) {
					arg = filepath.Join(launch.WorkingDir, arg)
				}
				api.queueMarkdown(arg)
			}
			return nil
		}},
	})
	if err != nil {
		return err
	}
	api.desktop = app
	for _, e := range api.endpoints() {
		if err := e.desktop(app); err != nil {
			return err
		}
	}
	return app.RunMain()
}

func servePreview(assets fs.FS, endpoints []endpoint, streams *omniweb.Streams) error {
	static, err := omniweb.Assets(assets)
	if err != nil {
		return err
	}
	listener, err := net.Listen("tcp", "127.0.0.1:7331")
	if err != nil {
		return err
	}
	defer listener.Close()
	host := listener.Addr().String()
	router := omniweb.NewRouter(32, 64<<10)
	for _, e := range endpoints {
		if err := e.preview(router); err != nil {
			return err
		}
	}
	rpc, err := omniweb.NewHTTP(router, omniweb.HTTPOptions{
		Streams: streams, Host: host, Origins: []string{"http://" + host, "http://127.0.0.1:5173"},
	})
	if err != nil {
		return err
	}
	mux := http.NewServeMux()
	mux.Handle("/", static)
	mux.Handle(omniweb.Prefix, rpc)
	server := &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Printf("http://%s", host)
	return server.Serve(listener)
}
