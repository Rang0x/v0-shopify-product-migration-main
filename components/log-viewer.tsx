"use client"

import { useRef, useEffect } from "react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Terminal, Trash2, Download } from "lucide-react"
import { cn } from "@/lib/utils"

export interface LogEntry {
  id: string
  timestamp: string
  level: "info" | "success" | "warning" | "error"
  message: string
}

interface LogViewerProps {
  logs: LogEntry[]
  onClear: () => void
}

const levelStyles = {
  info: "text-foreground",
  success: "text-green-500",
  warning: "text-yellow-500",
  error: "text-destructive",
}

const levelPrefixes = {
  info: "[INFO]",
  success: "[OK]",
  warning: "[WARN]",
  error: "[ERROR]",
}

export function LogViewer({ logs, onClear }: LogViewerProps) {
  const scrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight
    }
  }, [logs])

  const handleDownload = () => {
    const content = logs
      .map((log) => `${log.timestamp} ${levelPrefixes[log.level]} ${log.message}`)
      .join("\n")
    const blob = new Blob([content], { type: "text/plain" })
    const url = URL.createObjectURL(blob)
    const a = document.createElement("a")
    a.href = url
    a.download = `migration-log-${new Date().toISOString().split("T")[0]}.txt`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-primary" />
            <CardTitle className="text-base text-card-foreground">Logs</CardTitle>
            <span className="text-xs text-muted-foreground">({logs.length} entries)</span>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDownload}
              disabled={logs.length === 0}
              className="h-8 px-2 text-muted-foreground hover:text-foreground"
            >
              <Download className="h-4 w-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClear}
              disabled={logs.length === 0}
              className="h-8 px-2 text-muted-foreground hover:text-foreground"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <ScrollArea className="h-64 rounded-md border border-border bg-background">
          <div ref={scrollRef} className="p-3 font-mono text-xs space-y-1">
            {logs.length === 0 ? (
              <p className="text-muted-foreground">No logs yet. Start a migration to see output.</p>
            ) : (
              logs.map((log) => (
                <div key={log.id} className="flex gap-2">
                  <span className="text-muted-foreground shrink-0">{log.timestamp}</span>
                  <span className={cn("shrink-0 w-16", levelStyles[log.level])}>
                    {levelPrefixes[log.level]}
                  </span>
                  <span className={cn(levelStyles[log.level], "break-all")}>{log.message}</span>
                </div>
              ))
            )}
          </div>
        </ScrollArea>
      </CardContent>
    </Card>
  )
}
