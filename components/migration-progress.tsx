"use client"

import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Progress } from "@/components/ui/progress"
import { FolderOpen, Package, Image, Tags, CheckCircle2, XCircle, AlertTriangle } from "lucide-react"
import { cn } from "@/lib/utils"

interface ProgressItem {
  processed: number
  total: number
  skipped?: number
  errors?: number
}

export interface MigrationProgressData {
  status: "idle" | "running" | "completed" | "failed"
  progress: {
    collections: ProgressItem
    products: ProgressItem
    images: ProgressItem
    metafields: ProgressItem
  }
  startTime?: string
  endTime?: string
}

interface MigrationProgressProps {
  data: MigrationProgressData
}

const progressItems = [
  { key: "collections" as const, label: "Collections", icon: FolderOpen },
  { key: "products" as const, label: "Products", icon: Package },
  { key: "images" as const, label: "Images", icon: Image },
  { key: "metafields" as const, label: "Metafields", icon: Tags },
]

function calculatePercentage(item: ProgressItem): number {
  if (item.total === 0) return 0
  return Math.round((item.processed / item.total) * 100)
}

export function MigrationProgress({ data }: MigrationProgressProps) {
  const statusConfig = {
    idle: { label: "Ready", color: "text-muted-foreground", bgColor: "bg-muted" },
    running: { label: "Running", color: "text-primary", bgColor: "bg-primary/20" },
    completed: { label: "Completed", color: "text-green-500", bgColor: "bg-green-500/20" },
    failed: { label: "Failed", color: "text-destructive", bgColor: "bg-destructive/20" },
  }

  const status = statusConfig[data.status]

  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <CardTitle className="text-base text-card-foreground">Migration Progress</CardTitle>
          <div className={cn("px-2.5 py-1 rounded-full text-xs font-medium", status.bgColor, status.color)}>
            {status.label}
          </div>
        </div>
        {data.startTime && (
          <p className="text-xs text-muted-foreground">
            Started: {new Date(data.startTime).toLocaleString()}
            {data.endTime && ` | Ended: ${new Date(data.endTime).toLocaleString()}`}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-4">
        {progressItems.map(({ key, label, icon: Icon }) => {
          const item = data.progress[key]
          const percentage = calculatePercentage(item)
          const isComplete = item.processed === item.total && item.total > 0
          const hasErrors = (item.errors || 0) > 0

          return (
            <div key={key} className="space-y-2">
              <div className="flex items-center justify-between text-sm">
                <div className="flex items-center gap-2">
                  <Icon className="h-4 w-4 text-muted-foreground" />
                  <span className="text-foreground">{label}</span>
                </div>
                <div className="flex items-center gap-2">
                  {isComplete && !hasErrors && (
                    <CheckCircle2 className="h-4 w-4 text-green-500" />
                  )}
                  {hasErrors && (
                    <div className="flex items-center gap-1 text-destructive">
                      <XCircle className="h-4 w-4" />
                      <span className="text-xs">{item.errors}</span>
                    </div>
                  )}
                  {(item.skipped || 0) > 0 && (
                    <div className="flex items-center gap-1 text-yellow-500">
                      <AlertTriangle className="h-3.5 w-3.5" />
                      <span className="text-xs">{item.skipped} skipped</span>
                    </div>
                  )}
                  <span className="text-muted-foreground font-mono text-xs">
                    {item.processed}/{item.total}
                  </span>
                </div>
              </div>
              <Progress value={percentage} className="h-1.5" />
            </div>
          )
        })}
      </CardContent>
    </Card>
  )
}
