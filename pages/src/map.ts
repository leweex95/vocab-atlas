import { Deck, OrthographicView } from "@deck.gl/core";
import { ScatterplotLayer, TextLayer } from "@deck.gl/layers";
import type { RecentKind } from "./experience";
import type { LanguagePack, PackCluster, PackEntry, ProgressStatus } from "./types";

export type StatusOverlay = ReadonlyMap<string, ProgressStatus>;

const COLORS: Record<ProgressStatus, [number, number, number, number]> = {
  unassessed: [143, 153, 148, 220],
  exposed: [220, 151, 54, 255],
  partial: [59, 132, 187, 255],
  mastered: [53, 137, 97, 255],
  needs_practice: [190, 79, 68, 255],
};

function initialView(container: HTMLDivElement) {
  const scale = Math.max(1, Math.min(container.clientWidth, container.clientHeight) * 0.82);
  return { atlas: { target: [0.5, 0.5, 0] as [number, number, number], zoom: Math.log2(scale) } };
}

export function filterEntries(
  entries: PackEntry[],
  query: string,
  status: string,
  clusterId: string,
  statuses: StatusOverlay,
  levels?: ReadonlySet<string>,
  includeUnclassified = false,
): PackEntry[] {
  const normalizedQuery = normalizeSearch(query);
  return entries.filter((entry) => {
    if (!entry.cefr_level && !includeUnclassified) return false;
    const matchesText = !normalizedQuery || normalizeSearch(entry.lemma).includes(normalizedQuery)
      || entry.forms.some((form) => normalizeSearch(form) === normalizedQuery);
    const matchesStatus = status === "all" || (statuses.get(entry.id) ?? "unassessed") === status;
    const matchesCluster = clusterId === "all" || entry.cluster_id === clusterId;
    const matchesLevel = !entry.cefr_level ? includeUnclassified : !levels || levels.has(entry.cefr_level);
    return matchesText && matchesStatus && matchesCluster && matchesLevel;
  });
}

export function b2AndBelowUnmastered(entries: PackEntry[], statuses: StatusOverlay): number {
  const levels = new Set(["A1", "A2", "B1", "B2"]);
  return entries.filter((entry) => entry.cefr_level && levels.has(entry.cefr_level) && statuses.get(entry.id) !== "mastered").length;
}

export function normalizeSearch(text: string): string {
  return text.normalize("NFC").toLocaleLowerCase();
}

export function entryPosition(entry: PackEntry): [number, number] {
  return [entry.x, entry.y];
}

export class AtlasMap {
  private deck: Deck<OrthographicView[]>;
  private pack: LanguagePack;
  private statuses: StatusOverlay = new Map();
  private visibleEntries: PackEntry[] = [];
  private showLabels = false;
  private recent: ReadonlyMap<string, RecentKind> = new Map();
  private clusters: PackCluster[] = [];
  private dark = true;
  private selected?: (entry: PackEntry) => void;

  constructor(container: HTMLDivElement, pack: LanguagePack, onSelect: (entry: PackEntry) => void) {
    this.pack = pack;
    this.selected = onSelect;
    this.deck = this.createDeck(container);
    this.setPack(pack);
  }

  setPack(pack: LanguagePack): void {
    this.pack = pack;
    this.visibleEntries = pack.entries;
    this.recent = new Map();
    this.clusters = pack.clusters;
    this.updateLayers();
  }

  setData(entries: PackEntry[], statuses: StatusOverlay, clusters: PackCluster[], showLabels: boolean): void {
    this.visibleEntries = entries;
    this.statuses = statuses;
    this.showLabels = showLabels;
    this.clusters = clusters;
    this.updateLayers();
  }

  setRecent(recent: ReadonlyMap<string, RecentKind>): void { this.recent = recent; this.updateLayers(); }

  setTheme(dark: boolean): void { this.dark = dark; this.updateLayers(); }

  resetView(container: HTMLDivElement): void {
    this.deck.finalize();
    this.deck = this.createDeck(container);
    this.updateLayers();
  }

  destroy(): void {
    this.deck.finalize();
  }

  private createDeck(container: HTMLDivElement): Deck<OrthographicView[]> {
    return new Deck({
      parent: container,
      views: [new OrthographicView({ id: "atlas", controller: true })],
      initialViewState: initialView(container),
      layers: [],
      pickingRadius: 4,
      onClick: ({ object }) => {
        if (object && "lemma" in object) this.selected?.(object as PackEntry);
      },
      getTooltip: ({ object }) => object && "lemma" in object ? { text: `${object.lemma}\n${object.id}` } : null,
    });
  }

  private updateLayers(clusters = this.clusters): void {
    const points = new ScatterplotLayer<PackEntry>({
      id: "vocabulary-points",
      data: this.visibleEntries,
      getPosition: entryPosition,
      getRadius: 0.0009,
      radiusUnits: "common",
      radiusMinPixels: 0.7,
      radiusMaxPixels: 4,
      getFillColor: (entry) => COLORS[this.statuses.get(entry.id) ?? "unassessed"],
      updateTriggers: { getFillColor: [this.statuses] },
      stroked: false,
      pickable: true,
      autoHighlight: true,
    });
    const labels = new TextLayer<PackCluster>({
      id: "cluster-labels",
      data: this.showLabels ? clusters : [],
      getPosition: (cluster) => [cluster.x, cluster.y],
      getText: (cluster) => cluster.label.split(",")[0].trim().slice(0, 14),
      getSize: 10,
      sizeUnits: "pixels",
      getColor: this.dark ? [194, 214, 225, 230] : [46, 67, 55, 230],
      getTextAnchor: "middle",
      getAlignmentBaseline: "center",
      pickable: false,
    });
    // Draw recent words over the filtered map, including words hidden by filters.
    const recentEntries = this.pack.entries.filter(entry => this.recent.has(entry.id));
    const recent = new ScatterplotLayer<PackEntry>({
      id: "recent-practice",
      data: recentEntries,
      getPosition: entryPosition,
      radiusUnits: "pixels",
      getRadius: 8,
      stroked: true,
      filled: true,
      lineWidthUnits: "pixels",
      getLineWidth: 2,
      getFillColor: entry => this.recent.get(entry.id) === "mastered" ? [61, 255, 164, 170] : this.recent.get(entry.id) === "assessed" ? [70, 180, 255, 160] : [255, 188, 70, 150],
      getLineColor: entry => this.recent.get(entry.id) === "mastered" ? [80, 255, 170, 255] : this.recent.get(entry.id) === "assessed" ? [94, 195, 255, 255] : [255, 199, 100, 255],
      updateTriggers: { getFillColor: [this.recent], getLineColor: [this.recent] },
      pickable: true,
      autoHighlight: true,
    });
    this.deck.setProps({ layers: [points, labels, recent] });
  }
}