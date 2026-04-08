"use client"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Store, ArrowRight } from "lucide-react"

interface StoreConfig {
  url: string
  accessToken: string
}

interface StoreConfigFormProps {
  source: StoreConfig
  destination: StoreConfig
  onSourceChange: (config: StoreConfig) => void
  onDestinationChange: (config: StoreConfig) => void
  disabled?: boolean
}

export function StoreConfigForm({
  source,
  destination,
  onSourceChange,
  onDestinationChange,
  disabled = false
}: StoreConfigFormProps) {
  return (
    <div className="flex flex-col lg:flex-row gap-4 items-stretch">
      <Card className="flex-1 border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-primary" />
            <CardTitle className="text-base text-card-foreground">Source Store</CardTitle>
          </div>
          <CardDescription className="text-muted-foreground">
            The store to migrate products from
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="source-url" className="text-sm text-foreground">Store URL</Label>
            <Input
              id="source-url"
              placeholder="https://mystore.myshopify.com"
              value={source.url}
              onChange={(e) => onSourceChange({ ...source, url: e.target.value })}
              disabled={disabled}
              className="bg-input border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="source-token" className="text-sm text-foreground">Access Token</Label>
            <Input
              id="source-token"
              type="password"
              placeholder="shpat_xxxxxxxxxxxxx"
              value={source.accessToken}
              onChange={(e) => onSourceChange({ ...source, accessToken: e.target.value })}
              disabled={disabled}
              className="bg-input border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
        </CardContent>
      </Card>

      <div className="hidden lg:flex items-center justify-center px-2">
        <ArrowRight className="h-6 w-6 text-muted-foreground" />
      </div>

      <Card className="flex-1 border-border bg-card">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-2">
            <Store className="h-4 w-4 text-primary" />
            <CardTitle className="text-base text-card-foreground">Destination Store</CardTitle>
          </div>
          <CardDescription className="text-muted-foreground">
            The store to migrate products to
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="dest-url" className="text-sm text-foreground">Store URL</Label>
            <Input
              id="dest-url"
              placeholder="https://newstore.myshopify.com"
              value={destination.url}
              onChange={(e) => onDestinationChange({ ...destination, url: e.target.value })}
              disabled={disabled}
              className="bg-input border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="dest-token" className="text-sm text-foreground">Access Token</Label>
            <Input
              id="dest-token"
              type="password"
              placeholder="shpat_xxxxxxxxxxxxx"
              value={destination.accessToken}
              onChange={(e) => onDestinationChange({ ...destination, accessToken: e.target.value })}
              disabled={disabled}
              className="bg-input border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
