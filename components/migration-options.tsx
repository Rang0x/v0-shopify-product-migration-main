"use client"

import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Settings2, FolderTree, Package, Image, FileCode2, FlaskConical, Zap } from "lucide-react"

export interface MigrationOptionsState {
  includeCollections: boolean
  includeProducts: boolean
  includeImages: boolean
  includeMetafields: boolean
  dryRun: boolean
  maxProducts: number | null
}

interface MigrationOptionsProps {
  options: MigrationOptionsState
  onChange: (options: MigrationOptionsState) => void
  disabled?: boolean
}

export function MigrationOptions({ options, onChange, disabled = false }: MigrationOptionsProps) {
  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-primary" />
          <CardTitle className="text-base text-card-foreground">Migration Options</CardTitle>
        </div>
        <CardDescription className="text-muted-foreground">
          Select what data to migrate from source to destination
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-background">
            <Switch
              id="collections"
              checked={options.includeCollections}
              onCheckedChange={(checked) => onChange({ ...options, includeCollections: checked })}
              disabled={disabled}
            />
            <div className="flex items-center gap-2">
              <FolderTree className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="collections" className="text-sm text-foreground cursor-pointer">
                Collections
              </Label>
            </div>
          </div>
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-background">
            <Switch
              id="products"
              checked={options.includeProducts}
              onCheckedChange={(checked) => onChange({ ...options, includeProducts: checked })}
              disabled={disabled}
            />
            <div className="flex items-center gap-2">
              <Package className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="products" className="text-sm text-foreground cursor-pointer">
                Products
              </Label>
            </div>
          </div>
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-background">
            <Switch
              id="images"
              checked={options.includeImages}
              onCheckedChange={(checked) => onChange({ ...options, includeImages: checked })}
              disabled={disabled || !options.includeProducts}
            />
            <div className="flex items-center gap-2">
              <Image className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="images" className="text-sm text-foreground cursor-pointer">
                Product Images
                {!options.includeProducts && (
                  <span className="ml-1 text-xs text-muted-foreground">(requires products)</span>
                )}
              </Label>
            </div>
          </div>
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-background">
            <Switch
              id="metafields"
              checked={options.includeMetafields}
              onCheckedChange={(checked) => onChange({ ...options, includeMetafields: checked })}
              disabled={disabled}
            />
            <div className="flex items-center gap-2">
              <FileCode2 className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="metafields" className="text-sm text-foreground cursor-pointer">
                Metafields
              </Label>
            </div>
          </div>
          <div className="flex items-center gap-3 p-3 rounded-lg border border-border bg-primary/5">
            <Switch
              id="dryrun"
              checked={options.dryRun}
              onCheckedChange={(checked) => onChange({ ...options, dryRun: checked })}
              disabled={disabled}
            />
            <div className="flex items-center gap-2">
              <FlaskConical className="h-4 w-4 text-primary" />
              <Label htmlFor="dryrun" className="text-sm text-foreground cursor-pointer">
                Dry Run
                <span className="ml-1 text-xs text-muted-foreground">(test only)</span>
              </Label>
            </div>
          </div>
          <div className="flex flex-col gap-2 p-3 rounded-lg border border-border bg-background">
            <div className="flex items-center gap-2">
              <Zap className="h-4 w-4 text-muted-foreground" />
              <Label htmlFor="maxProducts" className="text-sm text-foreground cursor-pointer">
                Max Products
              </Label>
            </div>
            <Input
              id="maxProducts"
              type="number"
              min="1"
              placeholder="Leave empty for all"
              value={options.maxProducts ?? ''}
              onChange={(e) => onChange({
                ...options,
                maxProducts: e.target.value ? parseInt(e.target.value, 10) : null
              })}
              disabled={disabled || !options.includeProducts}
              className="h-8 text-sm"
            />
            <p className="text-xs text-muted-foreground">For testing with limited products</p>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
