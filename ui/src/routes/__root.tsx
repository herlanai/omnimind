import { RanyeProvider, Button } from "@openvibekit/ranyeui";
import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";
import "katex/dist/katex.min.css";
import styles from "@/styles.css?url";

const workbenchAccent = "soot";

export const Route = createRootRoute({
  head: () => ({
    meta: [{ charSet: "utf-8" }, { name: "viewport", content: "width=device-width, initial-scale=1" }, { title: "omnimind · 创作工作台" }],
    links: [
      { rel: "stylesheet", href: styles },
      { rel: "icon", type: "image/png", href: "/omnimind-icon.png" },
    ],
  }),
  component: () => <Outlet />,
  shellComponent: ({ children }: { children: ReactNode }) => (
    <html lang="zh-CN" data-ranye="light" data-ranye-accent={workbenchAccent}>
      <head><HeadContent /></head>
      <body><RanyeProvider theme="light" accent={workbenchAccent} finish="raised">{children}</RanyeProvider><Scripts /></body>
    </html>
  ),
  errorComponent: ({ error, reset }) => (
    <main className="loading-screen">
      <h1>工作台遇到错误</h1>
      <p>{error instanceof Error ? error.message : '请重新打开工作台'}</p>
      <Button onClick={reset}>重新打开工作台</Button>
    </main>
  ),
  notFoundComponent: () => <main className="p-12"><h1>页面不存在</h1><a href="/">返回首页</a></main>,
});
