export interface PackManifest {
  schema_version: number;
  pack_version: string;
  language_id: string;
  display_name: string;
  direction: "ltr" | "rtl";
  default_locale: string;
  pronunciation_variants: Array<{ id: string; label: string; locale: string }>;
  entry_count: number;
  assets: Record<string, { path: string; sha256: string }>;
  embedding_model: string;
  build_seed: number;
  assessment_prompt_version: string;
  assessment_prompt_templates: string[];
}

export interface PackIndexItem {
  language_id: string;
  display_name: string;
  manifest: string;
}

export type ProgressStatus = "unassessed" | "exposed" | "partial" | "mastered" | "needs_practice";

export interface WordSense {
  id: string;
  pos: string;
  definition: string;
  examples: string[];
  source_id: string;
  translations?: Record<string, string[]>;
  translation_sources?: Record<string, string>;
}

export interface PackEntry {
  id: string;
  canonical_id?: string;
  lemma: string;
  frequency_rank: number | null;
  frequency_zipf?: number | null;
  cefr_level?: "A1" | "A2" | "B1" | "B2" | "C1" | "C2" | null;
  cefr_source?: string;
  cefr_basis?: "source" | "inherited" | "estimated";
  stress_form?: string;
  forms: string[];
  senses: WordSense[];
  pronunciations: Array<{ variant_id: string; ipa: string | null; audio_url: string | null }>;
  cluster_id: string;
  x: number;
  y: number;
}

export interface PackCluster {
  id: string;
  label: string;
  representative_entry_ids: string[];
  x: number;
  y: number;
}

export interface LanguagePack {
  manifest: PackManifest;
  entries: PackEntry[];
  clusters: PackCluster[];
  neighbors?: Record<string, string[]>;
  aliases?: Record<string, string>;
}
