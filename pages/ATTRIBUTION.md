# Language Pack Attribution

## Public pack redistribution

English and Russian adapted vocabulary pack data is distributed under CC BY-SA 4.0 (https://creativecommons.org/licenses/by-sa/4.0/), subject to the upstream attribution and license notices below and the per-pack `sources.json` records. This statement applies to the vocabulary data, not the application source. The CEFR-J source is attributed as The CEFR-J Wordlist Version 1.6, compiled by Yukio Tono, Tokyo University of Foreign Studies (https://www.cefr-j.org/download.html). The optional noncommercial Kelly list is not included in the public build.

## English (`en`)

The default setup builds 10,000 single-word Princeton WordNet 3.0 entries, including definitions, examples and inflections, adds wordfreq 3.1.1 frequency ranks and attested regular forms where available, and uses pinned `intfloat/multilingual-e5-small` revision `614241f622f53c4eeff9890bdc4f31cfecc418b3` for embeddings, clusters, coordinates and neighbors. This includes 147 inflection and syntax-marker aliases. The CEFR-J-only default labels 5,215 base entries for display; unmatched entries remain in the generated pack but are not plotted. Multiword lemmas are excluded, WordNet does not cover every English word, and no IPA data is included. Transformations and source checksums are recorded in `public/packs/en/sources.json`.

Wordfreq's frequency data is licensed under Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0). Attribution: Robyn Speer and the SUBTLEX authors. The adapted frequency-derived material must retain attribution and ShareAlike terms. License: https://creativecommons.org/licenses/by-sa/4.0/ . Source: https://github.com/rspeer/wordfreq .

The E5 model is licensed under the MIT License. Only model-derived numerical embeddings and their mapped outputs are included; model weights are not redistributed. Source and pinned revision: https://huggingface.co/intfloat/multilingual-e5-small/tree/614241f622f53c4eeff9890bdc4f31cfecc418b3 .

WordNet Release 3.0 license notice (required to accompany copies):

```text
WordNet Release 3.0

This software and database is being provided to you, the LICENSEE, by
Princeton University under the following license. By obtaining, using
and/or copying this software and database, you agree that you have
read, understood, and will comply with these terms and conditions.:

Permission to use, copy, modify and distribute this software and
database and its documentation for any purpose and without fee or
royalty is hereby granted, provided that you agree to comply with
the following copyright notice and statements, including the disclaimer,
and that the same appear on ALL copies of the software, database and
documentation, including modifications that you make for internal
use or for distribution.

WordNet 3.0 Copyright 2006 by Princeton University. All rights reserved.

THIS SOFTWARE AND DATABASE IS PROVIDED "AS IS" AND PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES, EXPRESS OR
IMPLIED. BY WAY OF EXAMPLE, BUT NOT LIMITATION, PRINCETON
UNIVERSITY MAKES NO REPRESENTATIONS OR WARRANTIES OF MERCHANT-
ABILITY OR FITNESS FOR ANY PARTICULAR PURPOSE OR THAT THE USE
OF THE LICENSED SOFTWARE, DATABASE OR DOCUMENTATION WILL NOT
INFRINGE ANY THIRD PARTY PATENTS, COPYRIGHTS, TRADEMARKS OR
OTHER RIGHTS.

The name of Princeton University or Princeton may not be used in
advertising or publicity pertaining to distribution of the software
and/or database. Title to copyright in this software, database and
any associated documentation shall at all times remain with
Princeton University and LICENSEE agrees to preserve same.
```

## Russian (`ru`)

The Russian pack contains 4,702 headwords grouped from OpenRussian.org API records in ranks 1-10,000. Entries include OpenRussian's source A1-C2 level, part of speech, English glosses and stress where explicitly marked. Unlabeled API records are excluded. The API snapshot SHA-256 and retrieval time are recorded in `public/packs/ru/sources.json`.

OpenRussian dictionary data is licensed under Creative Commons Attribution-ShareAlike 4.0 International (CC BY-SA 4.0). Attribute OpenRussian.org and share adaptations under CC BY-SA 4.0. Source: https://en.openrussian.org/dictionary-data. License: https://creativecommons.org/licenses/by-sa/4.0/ .

Inflection forms are supplemented from the OpenRussian GitHub CSV backup (files last updated 2020-09-09), under the same license. Matching is by exact base lemma. The pack omits the source's audio links and example sentences. Source: https://github.com/Badestrand/russian-dictionary .

## Synthetic test pack (`qaa`)

`qaa` is synthetic test data authored for this project. It is not a production language pack, a dictionary dataset, a verified set of examples, or pronunciation data. It remains installed only to exercise script handling and language-neutral UI/API behavior.
