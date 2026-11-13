# Alternative Open Opportunity Source Research

Assessment date: 12 November 2026

> Status note (13 November 2026): This is a historical assessment. Automated discovery, URL-assisted discovery, source bootstrap, and the Review Queue have since been disabled in the active application. This report does not describe currently available functionality.

## Result

No alternative source found in this investigation qualifies as a genuine, reusable feed of South African agricultural opportunities. No adapter or source configuration was changed, and no candidate was written to Neon. The previous six-source assessment is not repeated here; this report covers the alternative catalogue/API/feed routes requested.

## Candidate checks

| Candidate | Live access and actual results | Licence, constraints, and intended use | Decision |
|---|---|---|---|
| [openAFRICA CKAN Action API](https://open.africa/api/3/action/status_show) | The public API responded successfully (`CKAN 2.11.4`). Targeted South Africa group searches returned **0** for `bursary`, `scholarship`, `internship`, `learnership`, and `vacancy`. A South Africa agriculture search returned 110 datasets; a checked example was [Limpopo Department: Agriculture 2018-19](https://open.africa/api/3/action/package_show?id=3047d717-15af-4873-9f0b-7ad5feabe23c), with PDF/XLSM budget resources, not offers. A `job` search returned three matches; a checked example was [Jobs Fund Budget 2020](https://open.africa/api/3/action/package_show?id=36300667-da5b-4c34-9332-1e11a1914c45), a single PDF budget resource, not job openings. A global `bursary` search returned two datasets, including Kenyan constituency spending/plans rather than South African bursary advertisements. | The API exposes per-dataset `license_id`, `license_title`, `license_url` where supplied, `isopen`, `resources`, and `extras`. The [license list](https://open.africa/api/3/action/license_list) includes `notspecified`, CC BY, CC0, ODbL, and generic `other-pd`/public-domain entries. The checked South African agriculture and Jobs Fund records report `license_id: other-pd` and `isopen: true`, but their metadata has no license URL or opportunity-specific polling/attribution constraints; the generic label does not establish terms for unrelated material. CKAN's [API documentation](https://docs.ckan.org/en/2.11/api/index.html) documents programmatic API access, but is not a blanket content-reuse licence. For the returned budget records, no opportunity title, deadline, application link, or candidate feed exists to display. | **Not suitable.** The API is live and metadata is structured, but searches did not return relevant current opportunity records. No feed adapter should be pointed at this catalog for opportunity ingestion. |
| [Vulekamali datasets harvested by openAFRICA](https://open.africa/api/3/action/package_search?q=agriculture&fq=groups%3Asouth-africa&rows=10) | openAFRICA search returns historical National/Provincial budget datasets and references Vulekamali's datastore/API. The referenced `vulekamali.gov.za` and `data.vulekamali.gov.za` hosts did not resolve from this environment during direct checks; no live opportunity endpoint could be verified. | The openAFRICA records provide dataset-level license identifiers, not a single Vulekamali opportunity-feed licence. The checked agriculture budget record is marked `other-pd`; this is not evidence that separate vacancy or bursary advertisements may be collected or republished. | **Not suitable.** No accessible opportunity API or opportunity records were confirmed. |
| [South African government RSS](https://www.gov.za/rss.xml) | The feed fetch succeeded. Its latest returned item was an Electronic Communications Act notice concerning a radio-spectrum/broadcasting licence, not an agricultural opportunity. No opportunity record with a closing date or application URL was returned in the fetched item. The reuse limitations for gov.za were already documented in the [prior eligibility report](./discovery-source-eligibility.md); this feed result does not change that decision. | RSS availability proves that the endpoint serves XML; it does not grant feed polling or republication rights. The prior assessment did not find an applicable grant for the app's intended automated use. | **Not suitable.** The fetched content was not an opportunity, and the known reuse gap remains. |
| [DPSA](https://www.dpsa.gov.za/) RSS route checks | The official site root responded but showed “No tenders are currently open.” The checked `/newsroom/rss-feed/` and `/newsroom/rss.xml` URLs returned 404. No RSS/Atom opportunity feed was verified. | Without a verified feed or applicable feed terms, there is no basis to poll or display records from a feed. | **Not suitable.** No feed endpoint was found at the checked routes. |
| [South African open-data catalogue host](https://www.data.gov.za/) | Both `data.gov.za` and `www.data.gov.za` failed DNS resolution from this environment, including the attempted CKAN status endpoint. The service and API could not be verified; this is an environment observation, not proof the catalogue is globally retired. | No current catalogue terms, API polling conditions, or dataset licence records could be retrieved. | **Unverified; not eligible.** Do not configure it unless its official endpoint and dataset-specific reuse terms can be independently verified. |

## What this establishes

- openAFRICA is a working searchable catalogue/API, not a feed of live job, bursary, internship, or learnership adverts. Its dataset licences are per-record and are not inherited by unrelated source content. The checked South African records are budgets or statistics, not actionable opportunities.
- One official RSS URL was fetched, but the observed content was a government notice, not an opportunity. The other checked official RSS routes returned 404.
- No source in this alternative-route sample returned a genuine South African agricultural opportunity with verified title, deadline, and official application URL under terms that permit the intended automated reuse.
- No production source was enabled; no mock or unverified candidate was created. No database identity, credentials, authentication, Expo configuration, or existing manual/admin workflow was changed.

## Practical alternative

The least risky path is a **publisher-operated RSS/Atom/JSON feed with explicit public reuse terms**, rather than scraping advertisements or relying on a catalog's general “open data” label. A usable source agreement/feed should specify:

1. A licence covering the short factual fields and their republication in AgriOpportunity (for example CC BY 4.0 or CC0 where the publisher can apply it).
2. Attribution text and a canonical original advertisement/application URL.
3. Permission for automated polling, a published interval or rate limit, and a stable feed/API URL.
4. Structured fields for title, organisation, category, location, dates, eligibility, application instructions, and withdrawals/updates.

The existing feed adapter can be reused once such an official feed is identified and its terms independently confirm those scopes. Imported records should continue to enter the existing administrator Review Queue; approval remains required before public listing. Until then, administrator-created opportunities are the practical supported source of verified listings.
