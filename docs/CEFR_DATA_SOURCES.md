# CEFR Data Sources

## English

The default pack uses CEFR-J Wordlist 1.6 (A1-B2), which permits research and commercial use with attribution. Source and terms: https://www.cefr-j.org/download.html. Matching uses normalized lemma and part of speech; inflection aliases inherit the base label. Of 9,853 base entries, 5,215 are labeled and shown; unclassified entries are hidden. Source checksums are pinned in `src/vocab_atlas/cefr.py`.

The optional Kelly list adds levels through C2 but is licensed CC BY-NC-SA 2.0, so it must not be used for commercial redistribution. Source: https://ssharoff.github.io/kelly/.

## Russian

The pack uses OpenRussian API records with source-provided CEFR labels, ranks, parts of speech, stress marks, and English glosses. The 4,702 included headwords are derived from the top-10,000 records; unlabeled records are omitted. OpenRussian data and the supplemental 2020 inflection CSVs are CC BY-SA 4.0. Attribute OpenRussian and share adaptations under the same terms. Sources: https://en.openrussian.org/dictionary-data and https://github.com/Badestrand/russian-dictionary.