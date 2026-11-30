import React, { useState, useEffect, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Box, Search, ShieldCheck, Copy, Check, Download, Loader2, AlertTriangle, HardDrive } from 'lucide-react';
import { Card } from '../../components/ui/card';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Badge } from '../../components/ui/badge';
import { catalogService } from '../../services/catalogService';
import { dockerService } from '../../services/dockerService';
import { CatalogItem, CatalogCategory } from '../../types/catalog';
import type { DockerImageItem } from '../../types/docker';
import { copyToClipboard } from '../../lib/clipboard';
import { downloadLabel, isDownloadable, isOnServer, type PullState } from './catalogLogic';

export function CatalogPage() {
  const [catalogItems, setCatalogItems] = useState<CatalogItem[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<CatalogCategory | 'all'>('all');
  // Lets other pages deep-link into a pre-filtered catalog rather than dropping
  // the visitor at the top of an unfiltered list.
  const [searchParams] = useSearchParams();
  const [search, setSearch] = useState(searchParams.get('q') || '');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // null until read, and null again if the agent could not list images: unknown, not "none".
  const [localImages, setLocalImages] = useState<DockerImageItem[] | null>(null);
  const [pulls, setPulls] = useState<Record<string, PullState>>({});

  const loadImages = useCallback(async () => {
    const { images, error } = await dockerService.fetchImages();
    setLocalImages(error ? null : images);
  }, []);

  useEffect(() => {
    catalogService.fetchCatalog().then(setCatalogItems);
    void loadImages();
  }, [loadImages]);

  /**
   * Downloads the image onto the host through the agent (docker pull), so nothing has to be copied
   * into a terminal. The result shown is the agent's own output, and "On server" is re-read from the
   * agent afterwards rather than assumed from a success flag.
   */
  const download = async (item: CatalogItem) => {
    if (!item.image || pulls[item.id]?.phase === 'pulling') return;
    setPulls((p) => ({ ...p, [item.id]: { phase: 'pulling' } }));
    const res = await dockerService.pullImage(item.image);
    setPulls((p) => ({
      ...p,
      [item.id]: { phase: res.success ? 'done' : 'failed', message: res.output },
    }));
    if (res.success) void loadImages();
  };

  /**
   * The command that actually deploys an item.
   *
   * Container entries get a `docker run` line built from their documented ports
   * and env. OS templates, VM appliances and multi-service stacks are not a
   * single container, so they carry their own `installCommand` - without it
   * their cards rendered a permanently disabled button.
   */
  const commandFor = (item: CatalogItem): string | null => {
    if (item.installCommand) return item.installCommand;
    if (!item.image) return null;
    const ports = (item.defaultPorts || []).map((p) => `-p ${p}:${p}`).join(' ');
    const env = Object.entries(item.defaultEnv || {})
      .map(([k, v]) => `-e ${k}=${v}`)
      .join(' ');
    return ['docker run -d --name', item.id, ports, env, item.image].filter(Boolean).join(' ');
  };

  const copyRunCommand = async (item: CatalogItem) => {
    const cmd = commandFor(item);
    if (!cmd) return;

    // Falls back to execCommand, so this works over plain HTTP too.
    if ((await copyToClipboard(cmd)) === 'copied') {
      setCopiedId(item.id);
      setTimeout(() => setCopiedId(null), 2000);
      return;
    }
    window.prompt('Copy the run command:', cmd);
  };

  const categories: { id: CatalogCategory | 'all'; label: string }[] = [
    { id: 'all', label: 'All Catalog' },
    { id: 'applications', label: 'Applications' },
    { id: 'stacks', label: '1-Click Stacks' },
    { id: 'docker_images', label: 'Docker Images' },
    { id: 'vm_images', label: 'VM Images' },
    { id: 'operating_systems', label: 'OS Templates' },
    { id: 'plugins', label: 'Plugins' },
  ];

  const filtered = catalogItems.filter((item) => {
    const matchesCategory = selectedCategory === 'all' || item.category === selectedCategory;
    // Tags are matched too, so a deep link like ?q=database finds every engine
    // rather than only the one whose description happens to contain the word.
    const needle = search.toLowerCase();
    const matchesSearch =
      !needle ||
      item.name.toLowerCase().includes(needle) ||
      item.description.toLowerCase().includes(needle) ||
      (item.tags || []).some((tag) => tag.toLowerCase().includes(needle));
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-border/50 pb-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Box className="h-5 w-5 text-primary" />
            <span>Open Infrastructure Catalog</span>
          </h1>
          <p className="text-xs text-muted-foreground mt-0.5">
            Discover and deploy 1-Click application stacks, Docker containers, OS templates, and community plugins onto your VPS.
          </p>
        </div>
      </div>

      {/* Category Tabs & Search Bar */}
      <div className="flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center space-x-1 overflow-x-auto w-full md:w-auto bg-muted/40 p-1 rounded-lg border border-border/60">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap ${selectedCategory === cat.id ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                }`}
            >
              {cat.label}
            </button>
          ))}
        </div>

        <div className="relative w-full md:w-64">
          <Search className="absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search catalog apps..."
            className="pl-9 text-xs bg-card"
          />
        </div>
      </div>

      {/* Catalog Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
        {filtered.map((item) => (
          <Card key={item.id} className="bg-card/70 border-border/70 hover:border-primary/40 transition-all flex flex-col justify-between p-5 space-y-4">
            <div className="space-y-3">
              <div className="flex items-start justify-between">
                <div className="flex items-center space-x-3">
                  <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary/10 border border-primary/20 text-primary font-bold">
                    <Box className="h-5 w-5" />
                  </div>
                  <div>
                    <h3 className="font-bold text-sm text-foreground">{item.name}</h3>
                    <p className="text-[11px] text-muted-foreground font-mono">{item.version}</p>
                  </div>
                </div>

                <Badge variant="purple" className="text-[9px] px-1.5 py-0 uppercase">
                  {item.category}
                </Badge>
              </div>

              <p className="text-xs text-muted-foreground leading-relaxed line-clamp-2">{item.description}</p>

              <div className="flex flex-wrap gap-1">
                {item.tags.map((t) => (
                  <Badge key={t} variant="outline" className="text-[10px] py-0 px-1.5">
                    {t}
                  </Badge>
                ))}
              </div>
            </div>

            <div className="border-t border-border/60 pt-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                {/* Shows the publisher and image reference - facts the catalog actually carries.
                    Star ratings and deploy counts would need a registry the agent does not query,
                    and `downloadsCount.toLocaleString()` threw outright once they became null. */}
                <div className="flex items-center space-x-1.5 text-[11px] text-muted-foreground font-mono min-w-0">
                  {item.official && <ShieldCheck className="h-3.5 w-3.5 text-emerald-400 shrink-0" />}
                  <span className="truncate" title={item.image || item.publisher}>
                    {item.image || item.publisher}
                  </span>
                </div>

                {isDownloadable(item) ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {/* Still available: someone may want to run it on a different machine. */}
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => copyRunCommand(item)}
                      aria-label={`Copy the run command for ${item.name}`}
                      title="Copy the run command"
                      className="h-8 w-8 p-0"
                    >
                      {copiedId === item.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={pulls[item.id]?.phase === 'pulling'}
                      onClick={() => download(item)}
                      className="gap-1.5 text-xs"
                    >
                      {pulls[item.id]?.phase === 'pulling' ? (
                        <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download aria-hidden className="h-3.5 w-3.5" />
                      )}
                      <span>{downloadLabel(pulls[item.id]?.phase ?? 'idle', isOnServer(item.image, localImages))}</span>
                    </Button>
                  </div>
                ) : (
                  /* Not a single container image (an OS cloud image, a VM appliance or a multi-service
                     stack), so there is nothing the agent can pull: the command is the install. */
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!commandFor(item)}
                    onClick={() => copyRunCommand(item)}
                    className="gap-1.5 text-xs shrink-0"
                  >
                    {copiedId === item.id ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                    <span>{copiedId === item.id ? 'Copied' : 'Copy install cmd'}</span>
                  </Button>
                )}
              </div>

              {isOnServer(item.image, localImages) === true && pulls[item.id]?.phase !== 'failed' ? (
                <p className="flex items-center gap-1.5 text-[11px] text-emerald-400">
                  <HardDrive aria-hidden className="h-3 w-3" />
                  On server
                </p>
              ) : null}

              {pulls[item.id]?.phase === 'failed' ? (
                <p role="alert" className="flex items-start gap-1.5 text-[11px] text-rose-400">
                  <AlertTriangle aria-hidden className="mt-0.5 h-3 w-3 shrink-0" />
                  <span className="break-words">{pulls[item.id]?.message || 'The download failed.'}</span>
                </p>
              ) : null}
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}
