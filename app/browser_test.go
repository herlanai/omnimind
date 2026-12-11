package main

import (
	"context"
	"net/url"
	"strings"
	"testing"

	"golang.org/x/net/html"
)

func TestArticleReader(t *testing.T) {
	root, err := html.Parse(strings.NewReader(`<title>标题</title><nav>导航</nav><main><article><p>正文<strong>第一段</strong></p><script>隐藏</script><p><a href="/second">下篇</a></p></article></main>`))
	if err != nil {
		t.Fatal(err)
	}
	base, _ := url.Parse("https://example.org/news")
	page := extractArticle(root, base)
	if page.Title != "标题" || page.Text != "正文第一段\n\n下篇" || len(page.Links) != 1 || page.Links[0].URL != "https://example.org/second" {
		t.Fatalf("%+v", page)
	}
}

func TestReaderRejectsLocalTargets(t *testing.T) {
	for _, address := range []string{"file:///etc/hosts", "http://127.0.0.1/", "http://[::1]/", "http://169.254.169.254/", "http://10.0.0.1/"} {
		if _, err := readWeb(context.Background(), webRequest{address}); err == nil {
			t.Errorf("accepted %s", address)
		}
	}
}
