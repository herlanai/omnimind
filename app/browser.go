package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os/exec"
	"strings"
	"time"

	"golang.org/x/net/html"
	"golang.org/x/net/html/charset"
)

type webRequest struct {
	URL string `json:"url"`
}
type articlePage struct {
	URL   string       `json:"url"`
	Title string       `json:"title"`
	Text  string       `json:"text"`
	Links []webRequest `json:"links"`
}

func webURL(raw string) (*url.URL, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || (u.Port() != "" && u.Port() != "80" && u.Port() != "443") {
		return nil, errors.New("请输入有效的 HTTP 或 HTTPS 网页地址")
	}
	return u, nil
}

func openWeb(ctx context.Context, in webRequest) (bool, error) {
	u, err := webURL(in.URL)
	if err != nil {
		return false, err
	}
	err = exec.CommandContext(ctx, "/usr/bin/open", u.String()).Run()
	return err == nil, err
}

func publicDial(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	dialer := net.Dialer{Timeout: 4 * time.Second}
	for _, ip := range ips {
		ip = ip.Unmap()
		if !ip.IsGlobalUnicast() || ip.IsPrivate() || netip.MustParsePrefix("100.64.0.0/10").Contains(ip) || netip.MustParsePrefix("64:ff9b::/96").Contains(ip) {
			continue
		}
		conn, e := dialer.DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if e == nil {
			return conn, nil
		}
		err = e
	}
	if err != nil {
		return nil, err
	}
	return nil, errors.New("仅支持公开网页")
}

func readWeb(ctx context.Context, in webRequest) (articlePage, error) {
	var page articlePage
	u, err := webURL(in.URL)
	if err != nil {
		return page, err
	}
	client := http.Client{Timeout: 12 * time.Second, Transport: &http.Transport{DialContext: publicDial, DisableKeepAlives: true}, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) > 6 {
			return errors.New("网页重定向过多")
		}
		_, err := webURL(req.URL.String())
		return err
	}}
	req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	if err != nil {
		return page, err
	}
	req.Header.Set("Accept", "text/html,application/xhtml+xml,text/plain")
	req.Header.Set("User-Agent", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15")
	res, err := client.Do(req)
	if err != nil {
		return page, err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return page, errors.New("网页返回 " + res.Status)
	}
	typ := res.Header.Get("Content-Type")
	if typ != "" && !strings.HasPrefix(typ, "text/html") && !strings.HasPrefix(typ, "application/xhtml+xml") && !strings.HasPrefix(typ, "text/plain") {
		return page, errors.New("请打开文章网页或纯文本链接")
	}
	reader, err := charset.NewReader(io.LimitReader(res.Body, 5<<20), typ)
	if err != nil {
		return page, err
	}
	root, err := html.Parse(io.LimitReader(reader, 5<<20))
	if err != nil {
		return page, err
	}
	page = extractArticle(root, res.Request.URL)
	if page.Text == "" {
		return page, errors.New("未提取到正文，请用系统浏览器打开")
	}
	return page, nil
}

func extractArticle(root *html.Node, base *url.URL) articlePage {
	page := articlePage{URL: base.String(), Title: base.Host}
	var body, main, article strings.Builder
	seen := map[string]bool{}
	var walk func(*html.Node, *strings.Builder)
	walk = func(n *html.Node, out *strings.Builder) {
		if n.Type == html.TextNode {
			out.WriteString(n.Data)
			return
		}
		if n.Type == html.ElementNode {
			switch n.Data {
			case "script", "style", "svg", "nav", "footer", "aside", "noscript", "template", "form", "iframe":
				return
			case "title":
				if n.FirstChild != nil {
					page.Title = n.FirstChild.Data
				}
				return
			case "main":
				out = &main
			case "article":
				out = &article
			case "p", "h1", "h2", "h3", "h4", "li", "div", "section", "br", "tr":
				out.WriteByte('\n')
				defer out.WriteByte('\n')
			}
			for _, attr := range n.Attr {
				if attr.Key == "hidden" || attr.Key == "aria-hidden" && attr.Val == "true" {
					return
				}
				if attr.Key == "id" && attr.Val == "js_content" {
					out = &article
				}
				if n.Data == "a" && attr.Key == "href" && len(page.Links) < 30 && len(attr.Val) < 1024 {
					link, err := base.Parse(attr.Val)
					if err == nil && (link.Scheme == "https" || link.Scheme == "http") && !seen[link.String()] {
						seen[link.String()] = true
						page.Links = append(page.Links, webRequest{link.String()})
					}
				}
			}
		}
		for child := n.FirstChild; child != nil; child = child.NextSibling {
			walk(child, out)
		}
	}
	walk(root, &body)
	for _, part := range []*strings.Builder{&article, &main, &body} {
		var lines []string
		for _, line := range strings.Split(part.String(), "\n") {
			if clean := strings.Join(strings.Fields(line), " "); clean != "" {
				lines = append(lines, clean)
			}
		}
		if len(lines) > 0 {
			page.Text = strings.Join(lines, "\n\n")
			break
		}
	}
	text := []rune(page.Text)
	if len(text) > 16000 {
		page.Text = string(text[:16000]) + "…（已截断）"
	}
	title := []rune(page.Title)
	page.Title = string(title[:min(150, len(title))])
	return page
}
