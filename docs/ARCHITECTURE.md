# Agent Office — Mimari Dokümanı

Bu doküman projenin mevcut mimarisini anlatır: bileşenler, veri akışı, tasarım
kararları ve güvenliğin nasıl ele alındığı. Güncel durum: V2b geliştirme
satırı (konuşma paneli tamam, kütüphane adımı sırada). Tarih: 2026-12-10.

---

## 1. Projenin kimliği

Agent Office bir **geliştirme ve görselleştirme aracıdır**, bir bilgi kaynağı
değildir. Kendisi D365 sorularını cevaplamaz; soruyu Strata'ya gönderir,
Strata'nın ajan/alt-ajan olay akımını (event stream) gözlemler ve bu akımı
2B karakterlerle bir "ofis" olarak canlandırır.

Bu ayrım mimarinin temelidir: tarayıcı asla Strata'ya doğrudan konuşmaz,
backend de Strata'nın ham formatı dışında bir şey bilir. Strata'ya özel her
şey tek bir modülde toplanır (`backend/src/strata-adapter.ts`); geri kalan
her şey Strata'dan bağımsız, test edilebilir "ofis olayları" diliyle çalışır.

Dizin yerleşimi:

| Dizin | Rol |
|---|---|
| `backend/` | Node.js (>= 23.6) TypeScript sunucusu. `node src/server.ts` ile doğrudan TS çalıştırılır (native type stripping); build adımı yoktur. Varsayılan port 8787. |
| `frontend/` | Vite + Phaser 3 + TypeScript ofis görselleştirmesi. `frontend/dist` backend tarafından statik servis edilir. |
| `scripts/` | Keşif/prob betikleri, fixture üretimi, doğrulama scriptleri. |
| `fixtures/replay/` | Sentetik (müşteri verisi içermeyen) demo replay dosyaları. |
| `docs/` | Tasarım ve rapor dokümanları. |
| `samples/`, `sessions/` | Ham historical yaklaşımlar ve JSONL oturum kayıtları — runtime çıktısı, gitignore'lu. |
| `STRATA_WORKSPACE_ROOT` (repo dışı) | Strata çalışma alanı: `kb/`, `agents/`, AGENTS.md. |

---

## 2. Yüksek seviyeli veri akışı

```
Strata (iç API, <workspace-id>)
   │  NDJSON akışı (POST /api/chat/stream)
   ▼
StrataClient ──► StreamTranslator ──► OfficeEvent ──► SessionLog (JSONL)
   │                    ▲                                  │
   │                    │ pollPending (2 sn)               ▼
   │              approvals.decideTool              WebSocket (/ws)
   │                    │                                  │
   └── /api/chat/approval ◄── REST /api/approvals/:id      ▼
                                                     Tarayıcı (store.ts)
                                                          │
                                              Phaser sahnesi + DOM panelleri
```

İki asenkron yol bir run'ı besler:

1. **Akış tüketimi** (`consumeStream`): Strata'nın NDJSON yanıtı satır satır
   okunur, her satır `StreamTranslator.feed()`'e verilir.
2. **Bekleyen onay yoklaması** (`pollPending`, 2 sn'de bir): Strata'nın
   `/api/agent/pending` listesi okunur. Strata'nın kendi kapısı bazen bizim
   otomatik onayladığımız çağrıları (ör. `microsoft_docs_search`, kb yazma)
   tutar; poll bunları çözer. Poll listesi argüman taşımaz, bu yüzden
   translator stream'de yakalanan argümanları `capturedTools` haritasında
   tutar ve `resolvePendingTool` ile politika yeniden değerlendirilir.

Her run bir `Run` nesnesidir: `runId`, Strata `sessionId`, `StreamTranslator`,
`SessionLog`, bekleyen onay haritası ve `finished` bayrağı.

---

## 3. Backend modülleri

### 3.1 `strata-adapter.ts` — Strata'nın tek bilgi kaynağı

Bu modül Strata'nın ham formatını **tek** bilen yerdir ve dört Phase-2 kuralını
uygular:

- **AUTH (madde 2):** `x-strata-token` sayfa token'ı (`GET /` içindeki
  `<meta name="strata-token">`) module-özel bir değişkende önbelleklenir; asla
  loglanmaz, diske yazılmaz. Tüm hata metinleri `redact()`'tan geçer — canlı
  token `[redacted-strata-token]` ile değiştirilir.
- **AGENT IDENTITY (madde 3):** Strata'nın canlı akımında alt-ajanın hangi
  ajan tanımını kullandığını söyleyen yapılandırılmış alan yoktur. Bu yüzden
  mimarın delegasyon açıklaması başına konan açık etiket (`[procurement] …`)
  ÖNCE kontrol edilir; etiket yoksa anahtar kelime tablosu uygulanır. Sıfır
  veya birden fazla kelime eşleşmesi (ya da bilinmeyen etiket) → `visitor`.
  Hiçbir şey tahmin edilmez.
- **CONFIDENCE (madde 4):** Yalnızca uzman cevabındaki `CONFIDENCE:` satırından
  parse edilir; satır yoksa `"unknown"`. Asla sezgisel türetilmez.
- **API SEÇİMİ (madde 7):** Resmi `/v1` API'si 2026-12-09'da değerlendirilip
  reddedildi (yalın OpenAI tarzı inference; ajan/çalışma alanı/oturum,
  delegasyon veya onay uçları yok). Bu yüzden adapter İÇ API'yi kullanır;
  `STRATA_API_KEY` kod tabanında hiçbir yerde okunmaz ya da kullanılmaz.

`StrataClient` üç iş yapar: `ask()` (tur başlat, NDJSON akışını döndür),
`decideApproval()` (kullanıcı kararını Strata'ya ilet) ve `listPending()`
(yalnızca ilgili chat'in bekleyenlerini filtreleyerek — bir run başka bir
run'ın tutulan çağrısına işlem yapmasın diye).

### 3.2 `StreamTranslator` — saf durum makinesi

Ham satırları ofis olaylarına çeviren, satır satır birim test edilebilen
makine. Başlıca davranışları:

- `status` (ebeveyn fazları → `waiting`/`thinking`/`researching`), `agent`
  (çocuk yaşam döngüsü: `queued`→`waiting`, `working`→`researching`,
  `completed`→`done`), `agent-tool` (araç çağrıları), `delta` (cevap
  parçaları biriktirilir) ve `done` tiplerini işler. Gürültü türleri
  (reasoning, stats, context…) atlanır.
- **Gürültü kuralı (madde 5):** durum olayları yalnızca ajan durumu GERÇEKTEN
  değiştiğinde yayılır; tekrarlanan `working` heartbeat'leri tek olaya iner.
- **Tool tekilleştirme (V2a):** Strata her çağrıyı `running` + `done` çifti
  olarak akıtır; translator çağrı başına TEK `tool_call` olayı yayar (ilk
  görüş kazanır), `callId` taşır. Böylece tüketici tam bir kez sayar.
- `ingestPending` / `markAutoApproved` / `resolvePendingTool`: poll döngüsüyle
  uzlaşma (bkz. §2).

### 3.3 `approvals.ts` — onay politikası ve araç sınıflandırma

**Genel otomatik onay yoktur.** Yalnızca üç kategori otomatik onaylanır:

1. web araması (`web_search`),
2. Microsoft Learn MCP araçları (açık allow-list — prefix'li ve çıplak adlar;
   "microsoft" geçen başka hiçbir isim otomatik onaylanmaz),
3. çözümlenmiş yolları `kb/` veya `agents/` içinde olan dosya OKUMALARI;
   yazmalar yalnızca `kb/` içinde (asla `agents/`).

Shell araçları yol ne olursa olsun asla otomatik onaylanmaz. Bilinmeyen her
şey `"approval"` → `approval_request` olayı yayılır, kullanıcı kararı
beklenir. **Fail-closed:** yolu çözülemeyen çağrı da `"approval"` döner.

**Yol sertleştirme:** her yol argümanı çalışma alan köküne göre mutlak
hale getirilir, normalize edilir ve OS `realpath` çözücüsünden geçirilir —
junction/symlink'ler kb/ dışına çağrı kaçıramaz. Var olmayan hedefler (yazma
hedefleri) en derin mevcut ataya düşürülüp eksik segmentler geri eklenir.

**Not (politik değişimi):** Strata tarafındaki onay politikası kullanıc tarafından
"ask"tan **"never"**a çekildi. Pratikte bu, Strata'nın artık çağrı tutmuyor
anklamaına gelir; ofis tarafındaki kapı (`approvals.ts`) yine de
`approval_request` olayları üretir ve kararlar UI için kaydedilir — Strata'ya
iletilecek bekleyen bir çağrı yoksa `approval_resolved` olayı
`forwarded: false` ile yayınlanır (server.ts'teki approve uç buna göre
davranır: iletmeyi dener, başarısız olursa kararı yine de kaydeder).

Aynı araç adı kümeleri ikinci bir sorumluluk taşır: `classifyTool` olay şeması
için kaba bir tür (`read`/`write`/`web`/`learn`/`shell`/`other`) ve çalışma
alanına göreli yol üretir (mutlak yol asla olay akımına sızmaz). `classifySource`
ise "aramalar / okunan sayfalar" sayaçları için araması/fetch araçlarını
ayırır. Kümelerin tek kaynağı hep bu dosyadır; frontend yalnızca aynı adları
aynı kümelerle eşleştirir.

### 3.4 `events.ts` — ofis olay sözlüğü

Arayüzün bildiği TEK olay sözlüğü. Strata'ya özel hiçbir şey burada yok.
Olay tipleri:

- `question` — run başlarken bir kez (V1a); replay run'ları `replay: true`
  taşır (V2b, panel bunu rozetler).
- `delegate` — mimar → uzman; `summary` (görünen ad) + `brief` (görev
  açıklaması, ~120 karakterde kesilmiş, "Waiting for its turn." ön eki
  temizlenmiş).
- `tool_call` — çağrı başına bir kez; `approval` durumu (`auto`/`requested`/
  `approved`/`denied`), `kind`, dosya araçları için `path`, `callId`,
  fetch-şekilli araçlar için `url`.
- `answer` — uzman cevabı; `confidence` (`verified` / `partially verified` /
  `not verified` / `unknown`) ve tam metin.
- `status` — beş durum: `idle`/`thinking`/`researching`/`waiting`/`done`.
- `final` — run'ın nihai cevabı.
- `approval_request` / `approval_resolved` — kapı olayları.
- `error` — kırmakttan geçmiş hata metni.

### 3.5 `server.ts` — HTTP + WebSocket + statik frontend

REST yüzeyi (özet):

| Uç | İşlev |
|---|---|
| `GET /api/health` | canlılık |
| `POST /api/questions {text}` | gözetlenen Strata run'ı başlat (202 + runId) |
| `GET /api/runs` | run'lar ve bekleyen onayları |
| `GET /api/approvals` | tüm bekleyen `approval_request`'ler |
| `POST /api/approvals/:id {decision}` | approve/deny; Strata'ya ilet, iletilemezse kaydet |
| `POST /api/replay {name}` | yakalanmış/sentetik akışı deterministik oynat |
| `WS /ws` | canlı ofis olay akışı |
| `GET /…` | `frontend/dist` statik (SPA fallback'li, `../` kaçışına kapalı) |

Yayın (`broadcast`) tüm açık WebSocket'leri tarar; aynı olay `SessionLog`'a
JSONL olarak yazılır — yani UI'nın gördüğü her şey diskte de durur (Phase 4
oynatma bunun üzerine kuruludur).

### 3.6 Replay subsystemi

`server.ts` içindeki `REPLAY_FILES` iki fixture tanır: `delegation-synthetic`
(sentetik delegasyon akışı; adapter test fixture'ı ile aynı) ve `demo-cross-module` (sentetik,
nötr, çapraz-modül demo: 8 araç çağrısı, 2 delegate, yapılandırılmış cevap).
`replay.ts` saf yardımcıları tutar (satır parse, pace hesabı); pacing
fixture başına `at` damgalarıyla kayıt aralıklarını takip eder (satır başına
tavan var), damgasız tarihsel yaklaşımlarda tür başına sabit beklemelere
düşer. Replay'de onaylar yerel çözülür — iletilecek canlı Strata
oturumu yoktur, karar yine de UI için kaydedilir.

---

## 4. Frontend mimarisi

Vite + Phaser 3 + TypeScript. Üç sahne, `?scene=` parametresiyle seçilir:

- **`office-v1.ts` (varsayılan):** V1 ofis sahnesi. Ofis, `map.ts`'teki tek
  bir MAP sabitidir (dünya metreleri cinsinden; 1 m = 1 zemin karosu).
  İzometrik projeksiyon `iso.ts`'te: U = V = 52 px/m (V0 göz testinin
  sonucu — prop'ların 128 px bucket'ı ~52 px/m ima eder; karakter paketi
  native 64 px/m'de kalır, bu belgelenmiş "chibi" stildir; kesirli ölçekleme
  asla yapılmaz). Depth sorting, RESIZE modu, kamera tam sayı zoom.
- **`office.ts` (legacy, `?scene=legacy`):** eski sabit haritalı daire ofis;
  yürü-yazı-delegasyon animasyonu, konuşma balonları, durum ikonları.
- **`scale-test.ts` (v0, `?scene=v0`):** ölçek testi; paneller gizlenir.

### 4.1 Durum yönetimi — `store.ts`

`store`, ofis olaylarını uygular ve görünen durumu tutar; Phaser sahnesi ve
DOM panelleri abonedir. Durum: ajan görünümleri (durum, son cevap,
aktiviteler, tutulan onay), bekleyen onaylar, son soru, `runActive`, seçim,
mevcut run'ın olay geçmişi (`history`) ve oturumun tüm **thread'leri**
(V2b: her soru + gerçekleşen her şey; 20 ile sınırlı, oturum içinde
temizlenmez). `history` yalnızca CURRENT run'ı tutar; overlay'ler ve
inspector tüm içeriğini buradan türer.

### 4.2 Animasyon kuyruğu — `anim.ts` + `walker.ts`

**Ground rule:** olay akışında olmamış hiçbir şey asla canlandırılamaz. Her
animasyon işi (job) kaynak olayın tipini ve `at` damgasını taşır
(`eventType`, `eventAt`); damgasız iş var olamaz (V1c debug logu bunu
kanıtlar — `__v1dev.jobLog()`). Kuyruk ajan başına FIFO; yeni yürüyüşler
eski bekleyen yürüyüşü yerinde bastırır. Oynatma hızı kuyruk derinliğine
bağlı: `rate = clamp(1 + 0.25*(depth-1), 1, 2.5)` — olay patlaması sırada
oynanır ama görünür şekilde hızlanır.

`walker.ts`: sabit waypoint düğümü listesi + elle yazılmış kenar listesi, BFS
ile yol, kenarlar boyunca lerp. Graph dışı pathfinding yok; her yürüyüş
sonlu mesafededir. `map.ts` yalnızca yerleşimdir (prop'lar, karakter evleri,
waypoint'ler); prop bucket'ları (32/64/128) sprite'ın ölçülmüş alpha bbox'ının
gerçek boyutla en iyi eşleşmesine göre seçilir.

### 4.3 Paneller — `conversation.ts`, `inspector.ts`, `main.ts`

- **Konuşma paneli (V2b):** sağ panel chat benzeri thread — Kubi'nin
  soruları balonlar, mimarın cevabı yapılandırılmış kartlar (KISA CEVAP
  vurgulu, gerisi katlanabilir, kaynaklar tıklanabilir chip'ler, uzman
  footer'ı) + ham aktivite logunun yerini alan okunur Timeline sekmesi +
  Enter ile gönderim. Her şey store'un thread'lerinden render edilir;
  hiçbir şey tahmin edilmez.
- **Karakter inspector (V2a):** karaktere tıklayınca açılan popover; yalnızca
  GERÇEK OLAYLARDAN türetilen içerik — run geçmişi, ajan istatistikleri ve
  sahnenin bekleyen animasyon kuyruğu snapshot'ı ("up next" listesi geçmişten
  kuyruğa girmiş işleri gösterir, gelecek işi asla).
- **`markdown.ts`:** bağımlılıksız mini markdown renderer. Önce HTML escape;
  böylece hiçbir olay/uzman metni markup enjekte edemez. Bağlantılar yalnız
  http(s).
- **`agent-stats.ts`:** ajan başına türetilmiş sayaçlar (aramalar, okunan
  sayfalar) — zamanlayıcıdan beslenen değer yok, tahmin yok.
- **`client.ts`:** WebSocket akışı + REST çağrıları; aynı kökenli göreli
  URL'ler (vite dev proxy'ler, prod'da backend kendisi servis eder).
  Yeniden bağlanma mantığı ve bağlantı durumu bildirimi burada.
- **`main.ts`:** Phaser'ı başlatır, panelleri store'a bağlar; onay kartları,
  replay demo butonu (run bitince yeniden etkinleşir) ve sayfa yenilemelerinde
  bekleyen onayları backend'den tohumlama.

Araç adı kümeleri frontend'de `agent-stats.ts`'te backend'in kümelerinin
bir aynası olarak durur (tasarım §3'ün buyurduğu gibi); tek kaynak hâlâ
backend `approvals.ts`.

---

## 5. Test ve doğrulama stratejisi

- **Backend:** birim testleri (`node --test`, `test/fixtures`'taki iki
  sentetik fixture üzerinden). `StreamTranslator` satır satır beslenerek test edilir;
  politika fonksiyonları (`decideTool`, `classifyTool`, `resolveToolPath`)
  saf olduğu için deterministik test edilir. Commit öncesi `npm test` +
  `npm run typecheck` (strict) zorunlu.
- **Frontend:** `npm run build` commit öncesi temiz olmalı.
- **Görsel doğrulama:** playwright-core tabanlı `scripts/verify-v1c.mjs` ve
  `scripts/verify-v2a.mjs`; ekran görüntüleri `docs/*.png`'e gider ve
  gitignore'lu (vendor sprite pikselleri — asla commit edilmez).
- **Fixture'lar:** adapter test fixture'ları (`delegation-synthetic.ndjson`,
  `no-delegation-synthetic.ndjson`) ve `fixtures/replay/demo-cross-module.jsonl`
  tamamen sentetik ve nötrdür.

---

## 6. Güvenlik ve veri kuralları

1. **Token hijyeni:** Strata token'ı yalnız adapter belleğinde; `redact()`
   tüm hata yollarını kapar. `STRATA_API_KEY` kullanılmaz.
2. **Yol sertleştirme:** realpath tabanlı politika değerlendirme (§3.3);
   mutlak yol bilgisi asla olay akımına sızmaz (yalnız çalışma alanına
   göreli yol).
3. **Statik servis:** `frontend/dist` içine kilitli, `../` kaçışları reddedilir.
4. **Müşteri verisi:** Repoda müşteri adı veya müşteri belge içeriği asla
   yok; her yerde nötr, uydurma örnekler. Herkese açık demo verisi
   fixture'dan gelmeli, gerçek kb'dan asla.
5. **Ground rule:** görselleştirilen hiçbir şey olay akışında olmamış olabilir.
6. **Git:** geri alınamaz komutlar (`reset --hard`, `clean`, `push --force`,
   history rewrite) kullanıcıya sorulmadan çalıştırılmaz.

---

## 7. Bilinen sınırlamalar ve sırada

- Strata her araç çağrısını running+done çifti olarak akıtıyor; frontend
  `callId` ile savunmacı tekilleştiriyor (şema düzeltmesi V2a'da indi).
- 35B mimar bazen tek-alan soruları delegatesiz cevaplıyor (bilinen
  davranış; replay fixture'ları bunun için var).
- `pollPending` Strata'nın argümansız pending listesinden yalnızca stream'de
  yakalanan argümanlarla politika değerlendirebiliyor; hiç stream edilmemiş
  çağrılarda fail-closed `approval` döner.
- Strata politikası artık "never": kapı olayları UI için üretilmeye devam
  eder, ama Strata'ya iletilecek bekleyen çağrı çoğu zaman olmaz
  (`forwarded: false`).
- Vendor karakter paketi lisansı DRAFT etiketli — herkese açık sürüm öncesi
  yeniden kontrol edilecek.
- V2b kapsamı: konuşma paneli (tamam), kütüphane rafı (`GET /api/library`,
  kb taraması salt-okunur, sentetik fixture switch'i), inspector içinden
  onay, replay ile doğrulama.

---

## 8. Özet

Mimari tek bir fikir üzerine kuruludur: **dar bir çeviri katmanı**. Strata'nın
kaotik ham akışı tek bir modülde ofis sözlüğüne çevrilir; politika, loglama
ve yayın bu sözlüğün üzerine saf fonksiyonlarla inşa edilir; frontend ise
yalnızca bu sözlüğü bilir ve hiçbir şey tahmin etmez. Bu sayede hem test
yüzeyi küçülür (saf fonksiyonlar + iki fixture), hem güvenlik yüzeyi
adapter'a toplanır, hem de UI'nin "gerçekten olanı" gösterdiği garanti
edilir.