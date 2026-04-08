"use client"

import { useState, useEffect, useCallback } from "react"
import useSWR from "swr"
import { Button } from "@/components/ui/button"
import { StoreConfigForm } from "@/components/store-config-form"
import { MigrationOptions, type MigrationOptionsState } from "@/components/migration-options"
import { MigrationProgress, type MigrationProgressData } from "@/components/migration-progress"
import { LogViewer, type LogEntry } from "@/components/log-viewer"
import { Play, Square, RotateCcw, Zap } from "lucide-react"
import { Spinner } from "@/components/ui/spinner"

interface StoreConfig {
  url: string
  accessToken: string
}

interface MigrationState extends MigrationProgressData {
  logs: LogEntry[]
}

const fetcher = (url: string) => fetch(url).then((res) => res.json())

export default function MigrationDashboard() {
  const [source, setSource] = useState<StoreConfig>({ url: "", accessToken: "" })
  const [destination, setDestination] = useState<StoreConfig>({ url: "", accessToken: "" })
  const [options, setOptions] = useState<MigrationOptionsState>({
    includeCollections: true,
    includeProducts: true,
    includeImages: true,
    includeMetafields: false,
    dryRun: false,
    maxProducts: null,
  })
  const [isStopping, setIsStopping] = useState(false)
  const [isStarting, setIsStarting] = useState(false)

  const { data, mutate } = useSWR<MigrationState>("/api/migrate", fetcher, {
    refreshInterval: 1000,
  })

  const isRunning = data?.status === "running"
  const canStart = source.url && source.accessToken && destination.url && destination.accessToken && !isRunning

  const handleStart = useCallback(async () => {
    if (!canStart) return

    setIsStarting(true)
    try {
      const response = await fetch("/api/migrate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source, destination, options }),
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || "Failed to start migration")
      }

      mutate()
    } catch (error) {
      console.error("Failed to start migration:", error)
    } finally {
      setIsStarting(false)
    }
  }, [canStart, source, destination, options, mutate])

  const handleStop = useCallback(async () => {
    setIsStopping(true)
    try {
      await fetch("/api/migrate", { method: "PUT" })
      mutate()
    } catch (error) {
      console.error("Failed to stop migration:", error)
    } finally {
      setIsStopping(false)
    }
  }, [mutate])

  const handleReset = useCallback(async () => {
    try {
      await fetch("/api/migrate", { method: "DELETE" })
      mutate()
    } catch (error) {
      console.error("Failed to reset:", error)
    }
  }, [mutate])

  const handleClearLogs = useCallback(async () => {
    await handleReset()
  }, [handleReset])

  const progressData: MigrationProgressData = {
    status: data?.status || "idle",
    progress: data?.progress || {
      collections: { processed: 0, total: 0 },
      products: { processed: 0, total: 0 },
      images: { processed: 0, total: 0 },
      metafields: { processed: 0, total: 0 },
    },
    startTime: data?.startTime,
    endTime: data?.endTime,
  }

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border bg-card">
        <div className="max-w-6xl mx-auto px-4 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-primary/10">
                <Zap className="h-5 w-5 text-primary" />
              </div>
              <div>
                <h1 className="text-xl font-semibold text-foreground">Shopify Migration</h1>
                <p className="text-sm text-muted-foreground">Migrate products between stores</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!isRunning && (data?.status === "completed" || data?.status === "failed") && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleReset}
                  className="border-border text-foreground hover:bg-secondary"
                >
                  <RotateCcw className="h-4 w-4 mr-2" />
                  Reset
                </Button>
              )}
              {isRunning && (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={handleStop}
                  disabled={isStopping}
                >
                  {isStopping ? (
                    <>
                      <Spinner className="h-4 w-4 mr-2" />
                      Stopping...
                    </>
                  ) : (
                    <>
                      <Square className="h-4 w-4 mr-2" />
                      Stop Migration
                    </>
                  )}
                </Button>
              )}
              {!isRunning && (
                <Button
                  onClick={handleStart}
                  disabled={!canStart || isStarting}
                  size="sm"
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  {isStarting ? (
                    <>
                      <Spinner className="h-4 w-4 mr-2" />
                      Starting...
                    </>
                  ) : (
                    <>
                      <Play className="h-4 w-4 mr-2" />
                      Start Migration
                    </>
                  )}
                </Button>
              )}
            </div>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        <StoreConfigForm
          source={source}
          destination={destination}
          onSourceChange={setSource}
          onDestinationChange={setDestination}
          disabled={isRunning}
        />

        <MigrationOptions options={options} onChange={setOptions} disabled={isRunning} />

        <div className="grid gap-6 lg:grid-cols-2">
          <MigrationProgress data={progressData} />
          <LogViewer logs={data?.logs || []} onClear={handleClearLogs} />
        </div>
      </main>
    </div>
  )
}
