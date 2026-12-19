# Performans ölçümleri

Gerçek telefonlarda alınan ölçümler. Her optimizasyondan önce ve sonra aynı protokolle ölçülür,
sonuç bu tabloya eklenir; böylece bir değişikliğin işe yarayıp yaramadığı sayılarla görülür.

## Nasıl ölçülür

1. Telefonu şarja **takmadan**, ölçümden önce birkaç dakika soğumaya bırak. Düşük güç modu kapalı.
2. Oyunu aç, ana ekranda **logoya (OTOBAN MAKAS 3D) art arda 5 kez dokun**. Sağ üstte
   "⏱ Ölçüm hazır" yazar. (Bilgisayarda adres sonuna `?perf` eklemek de aynı işi yapar.)
3. Standart senaryo: **Otoban · Gece · yoğun trafik · Audi A8**, çevrimdışı. Sürüşü başlat,
   ~200 km/s üstünde normal makas atarak sür. Duraklatılan süre sayılmaz.
4. 63 saniye sonra (ilk 3 sn ısınma, ayrıca raporlanır) oyun durur ve sonuç kartı açılır.
   **Kopyala**'ya bas ve satırı aşağıdaki "Ham sonuçlar" bölümüne cihaz modeliyle birlikte yapıştır.
5. Isınmayı görmek için aynı ölçümü arka arkaya 3 kez al (Tekrar ölç).

## Aynı koşullarda karşılaştırma

Sonuç kartı tarayıcıda son 12 ölçümün özetini tutar. Aynı cihaz ve ekran bilgileri,
çizim çözünürlüğü, sürüş ayarları ve ayna kullanımıyla eşleşen en son benzer ölçümü
otomatik seçer. Bölgeler arasında 10 saniyeden fazla süre kaymışsa veya kadrajdaki
ortalama araç sayısı 2'den fazla değişmişse o ölçümü atlar. Ölçüm sırasında saniyede
bir kontrol edilen ayarlar değişirse sonuç gösterilir ama geçmişe eklenmez.

Kartta önceki değer → yeni değer ve parantez içinde fark gösterilir. FPS artışı ve
kare süresinin düşmesi olumlu yöndedir. Çizim ve üçgen sayıları sahne yükünü gösterir.
Kopyalanan rapordaki `previousAt` karşılaştırılan ölçümün başlangıç zamanıdır.
`threeRevision` çalışan Three.js sürümünü, `previousThreeRevision` eşleşen kaydın
sürümünü gösterir. Örneğin `r170 → r184` iki farklı sürümün karşılaştırıldığını
belirtir. Eski kayıtta sürüm yoksa kartta “sürüm bilinmiyor” yazar. Rapor biçimini
belirten `v` alanı ayrı tutulur. Farklı rapor biçimleri otomatik eşleşmez.

Önce ve sonra aynı telefon, kamera, güç modu, trafik kalitesi ve hava durumunu kullan. Aynı güzergâhta benzer hızla sür. Farklı bölgelerde geçirilen süreler çok farklıysa bölge sonuçlarını ayrı değerlendir.

İkinci sürüm raporunda `trafficQuality`, `camera`, `cockpit` ve `power` ölçüm sonundaki tercihleri gösterir. Test sırasında ayarları sabit tut.

- `inView` ana kameranın görüş alanına giren trafik araçlarının yaklaşık sayısıdır. Öndeki aracın kapattığı araçlar da sayılabilir.
- `mirror.passes` ayna çizim sayısıdır. `cpuMs`, `calls` ve `triangles` ayna çizimi başına ortalamalardır. CPU süresine sahne hazırlığı ve 2D kokpitte görüntü aktarımı dahildir. Üçüncü sürümde GPU süreleri desteklenen cihazlarda ayrıca örneklenir.
- `zones` yalnızca geçilen bölgeleri içerir. Her bölge için süre, ortalama FPS, 33,4 ms üzerindeki kare sayısı ve kare başına ortalama üçgen sayısı kaydedilir.

### Üçüncü sürümde geçiş süreleri

`timings.cpuMs` ve `timings.gpuMs` içindeki her ölçümde ortalama, p95 ve örnek sayısı (avg, p95, n) bulunur. Süreler milisaniyedir. Yeni ölçümler yalnızca aynı rapor sürümüyle eşleşir. İlk v3 sürüşü yeni bir referans oluşturur.

- CPU tarafında `world` bir karedeki tüm HighwayWorld.update çağrılarını, `main` ana çizimi, `mirror` aynanın çizildiği karelerde ayna işlemini kapsar. `readback` 2D aynadaki piksel okumasıdır ve ayna süresine dahildir. Sürücü beklemeleri CPU tarafındaki geçen süreye yansır.
- GPU tarafında ana çizim ve ayna ayrı ölçülür. Her 11 kareden birinde o karede yapılan geçişler örneklenir. Sonuç hazır değilse beklenmez. `gpuSupported` uzantı desteğini gösterir. Geçerli örnek yoksa sonuç null kalır. CPU ve GPU süreleri örtüşebildiği için toplanmaz.
- Karşılaştırma kartında yalnız iki sürüşte de ölçülen sürelerin ortalamaları gösterilir. Ölçüm kapalıyken GPU sorgusu yapılmaz.

### 18 Aralık 2026 · Yol geometrisi CPU deneyi

Kontrol d1ef545, aday aynı Z kesitlerini yükleme sırasında indeksleyen sürüm. Node 26.8.1 ile gerçek HighwayWorld.update çalıştırıldı. Canvas çizim fonksiyonları taklit edildi. WebGL, trafik, kokpit ve tarayıcı kare zamanlaması bu deneye dahil değil. Her yol modunda bir ısınma turundan sonra sırası dönüşümlü altı çift koşu yapıldı. Bir koşu 0–2999 m arasında 1 m adımlı 3000 güncellemedir. Tablo, koşu başına ortalama güncelleme sürelerinin medyanını gösterir.

| Yol | Önce (µs) | Sonra (µs) | Kazanç (µs) |
| --- | ---: | ---: | ---: |
| Otoban | 24,83 | 7,08 | 17,75 |
| Pist | 48,20 | 18,43 | 29,77 |
| Gidiş-geliş | 22,42 | 4,84 | 17,58 |
| Otobana dönüş | 25,42 | 5,74 | 19,68 |

Yol modu değişimleri dahil her grupta 13 konumda karşılaştırılan toplam 454.818 koordinat bileşeni birebir eşleşti. Ölçülen fark kare başına 0,03 ms altında. Bu sonuçtan FPS veya GPU kazancı çıkarılamaz. Gerçek cihaz ölçümü bekleniyor.

## Alanlar

| Alan | Anlamı |
| --- | --- |
| `fps.avg` / `fps.low1` | Ortalama FPS / en kötü %1'lik karelerin FPS'i (takılma hissi) |
| `fps.thirds` | İlk, orta, son 20 sn'nin FPS'i — düşüyorsa telefon ısınıp yavaşlıyor |
| `frameMs` | Kare süresi yüzdelikleri (16.7 ms = 60 FPS) |
| `workMs` | JS'in bir karede harcadığı süre (fizik + çizim komutları). Kare süresi yüksek ama bu düşükse GPU ve kare zamanlamasını incele |
| `hitches` | 33/50/100 ms'yi aşan kare sayısı; `startMax` sürüşün ilk 3 sn'sindeki en uzun kare (shader derleme) |
| `pixelRatio` | Çizim çözünürlüğü (başlangıç, en düşük, son, düşüş sayısı). Aralık 2026'dan beri güç moduna göre sabit: hep aynı değeri gösterir, düşüş 0 |
| `draws` / `tris` | Kare başına çizim çağrısı ve üçgen (ayna + ana görüntü birlikte) |
| `mem` | Bellekteki geometri, doku ve shader programı sayısı |

## Özet tablo

| Tarih | Cihaz | iOS | Build / commit | Ort FPS | %1 FPS | Kare p95 / maks (ms) | >100 ms takılma | Çizim ort / maks | Not |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-10-31 | iPhone (model yazılmadı) | ? | 602a431 + ölçüm paneli | 53.1 | ? | 25 / 40 | 0 | 280 / 304 | Elle aktarıldı, JSON yok |
| 2026-10-31 | Mac (M5), headless Chrome | — | 602a431 + ölçüm paneli | 59.5 | 56.8 | 17.4 / 204 | 4 | 281 / 305 | Önce. Takılmalar: ilk araç aynaya girince shader derleme |
| 2026-10-31 | Mac (M5), headless Chrome | — | shader ön derleme + trafik çizim azaltma | 60 | 57.1 | 17.1 / 17.7 | 0 | 228 / 255 | Sonra (2 tur, ikisi de aynı). JS iş süresi 1.9 → 1.4 ms |

| 2026-11-12 | Mac, uygulama içi tarayıcı (1280×620) | — | 2ee7286 | 60 | ? | 17.9 / 22.7 | 0 | 228 / 260 | Önce. Üçgen ort / maks 133 bin / 145 bin. Ölçüm paneli değil, 30 sn elle örnekleme (aşağıda) |
| 2026-11-12 | Mac, uygulama içi tarayıcı (1280×620) | — | 2ee7286 + araç görünümü (commit yok) | 60 | ? | 18.0 / 22.6 | 0 | 230 / 267 | Sonra: trafikte gerçek modeller, dönen jant, yatma, yol ışığı. Üçgen ort / maks 177 bin / 203 bin |
| 2026-12-13 | iPhone, 414×896 @3x (XS Max / 11 Pro Max sınıfı) | 18.7 | 27a5074 (MSAA açık, telefonda 1,7x) | 59.9 | 47.6 | 19 / 33 | 0 | 48 / 60 | A8, otoban, gece, normal trafik. JS iş 2.9 ms ort / 6 ms p95; ilk 3 sn'de 155 ms shader derleme. Ekran kaydında 2x'te 42–47 FPS'ti |

### Trafikte kasma (2026-11-28)

Şikâyet: oyun özellikle trafiğe girince kasıyor. Telefonda ölçülmedi (cihaz yok); bulgular headless
Chromium'da (SwiftShader, yazılım GPU) ve kodu okuyarak çıkarıldı. Senaryo: Otoban · Gece · yoğun
trafik · A8, 18 araç oyuncunun önüne ve arkasına dizildi. SwiftShader'ın mutlak süreleri telefonu
temsil etmez (kare ~1 sn); yalnızca karşılaştırma ve sayım (üçgen, çizim, ana thread ms) için kullanıldı.

Bulunanlar ve yapılanlar:

- **Makas sesi her seferinde sıfırdan sentezleniyordu** (`audio.js → playMakasWhoosh`): ~20-25 bin
  örnek `Math.pow/sin/random` ile, makas başına masaüstünde 1,9 ms (tek) / 3,1 ms (çift) ana thread ve
  150-195 KB yeni bellek. Trafikte makas 1-2 sn'de bir gelir: her biri bir kare atlaması + GC. Artık her
  türün 3 hazır kopyası var (sürüş başında üretiliyor), rastgele biri çalınıyor; lastik ötüşü de aynı.
  30 sesin toplamı 5,7 ms (ilk ötüş üretimi dahil).
- **Uyarlamalı çözünürlük trafikle salınıyordu** (o zamanki `main.js → adaptRenderScale`; 6 Aralık 2026'da
  `3c2dd7e` ile tümden kaldırıldı, çözünürlük artık sabit, aşağıdaki kural yalnızca tarihçe): 48 FPS altında 1 adım
  düşüyor, 5 sn sonra geri çıkıyordu; her değişiklik canvas'ı yeniden ayırır (telefonda takılma).
  Trafik → düş, açık yol → çık, trafik → tekrar düş döngüsü sürüyordu. Yeni kural: 54 FPS altında düş
  (60 Hz ekranda 48-54 arası zaten titrek), tek tük uzun kareleri (GC vb.) hesaba katma, çıkmak için
  12 sn akıcı kare iste, çıkıştan sonra 30 sn içinde düşerse o seviye oturumun tavanı olur, tutan ölçek
  güç moduna göre kaydedilir (`otoban_render_scale_normal/_saver`) ve sonraki sürüş oradan başlar.
  Sentetik döngüde (5 dk, 10 sn trafik / 15 sn açık yol) eski kod 14 kez boyutlandırdı, yeni kod 2.
- **Sürüş HUD'unda 13 öğe `backdrop-filter: blur` ile kanvası bulanıklaştırıyordu** (skor, süre, km,
  butonlar, selektör, korna, makas bildirimleri). Altındaki yol her kare değiştiği için bulanıklık her
  kare yeniden hesaplanır; iPhone'da her biri ayrı bir birleştirme geçişi. Sürüşte kapalı
  (`body[data-ui='drive']`), kartlar biraz daha opak; menü ve duraklatma ekranı aynı.
- **Ayna, arkadaki araçları tam modelle çiziyordu.** Geçilen araçlar oyuncunun hemen arkasında kalır
  (~12 bin üçgenlik model, 70 m'den yakın). Ayna ~270 px genişliğinde: artık aynada her araç hafif
  kopyasından (`setMirrorDetail`), ana görüntüde yine tam modelden çiziliyor. Arkada 8 araçla ayna
  geçişi 65,8 bin → 33,3 bin üçgen; ana görüntü değişmedi (131.935).

Ölçülüp dokunulmayanlar (sonraki adaylar):

- Kabin (iç mekân) ekranın ~%60'ını kaplıyor; 63 bin üçgen, 25 parça, hepsi çift taraflı standart PBR.
  SwiftShader'da ana geçişin yarısı (bu, gizli yüzeyleri silmeyen bir yazılım GPU'su için abartılı;
  iPhone'un TBDR GPU'sunda daha az). Telefonda GPU darboğazı görülürse ilk bakılacak yer.
- Her standart malzeme pikselinde 2 spot (biri selektör, kapalıyken 0 şiddette ama yine hesaplanıyor),
  1 yönlü, 1 noktasal (kabin) ışık + ortam yansıması hesaplanıyor. Selektörü kısa far ışığıyla tek spotta
  birleştirmek bir ışık kazandırır ama selektör görünümü değişir.
- JS iş süresi kare başına ~1-1,5 ms (masaüstü); trafik simülasyonu (24 araç, O(n²)) ihmal edilebilir.

### Araç görünümü değişikliğinden çıkanlar (2026-11-12)

Ölçüm paneliyle değil, geliştirme modundaki `window.__game` üzerinden alındı: Otoban · Gece ·
yoğun trafik · A8, 190-200 km/s sabit, çarpışmalar yok sayılarak 30 sn boyunca her karede
`renderer.info` okundu. Aynı senaryo eski ve yeni kodda birer kez koşuldu; trafik dizilimi
rastgele olduğu için birkaç çizimlik fark gürültüdür.

- Çizim çağrısı değişmedi (228 → 230): dönüştürülmüş modeller çizim araçlarla aynı parça düzenini
  kullanıyor, jantlar vertex shader'da dönüyor, yol ışığı gece halesi mesh'ine eklendi.
- Üçgen ~%33 arttı (133 bin → 177 bin): 24 araçlık havuzun 8'i (sedanların tamamı, spor araçların
  üçü) artık ~11.500 üçgenlik model. Mac'te kare süresine yansımadı; telefonda ölçülmedi.
- Telefonda sorun çıkarsa ilk bakılacak yer: `tools/convert-traffic.mjs` → `BUDGET` (parça başına
  üçgen) ya da `src/trafficModels.js` → `MODELS_BY_TYPE` (hangi araçların model kullandığı).

### Bilgisayardaki ölçümden çıkanlar (2026-10-31)

- İşlemci yükü küçük: bir kare ~1.5 ms JS (yol bükülmesi 0.06 ms). Yolu shader'a taşımaya gerek yok.
- 200 ms'lik donmalar, arkadan gelen ilk trafik aracı dikiz aynasına girdiğinde boya ve plaka
  shader'larının aynaya özel (doğrusal çıkışlı, kabin ışığı olmayan) versiyonunun derlenmesinden.
  Çözüm: `warmShaders()` sürüş başında ekran ve ayna için her shader'ı önceden derliyor.
- Çizim çağrılarının ~%60'ı trafik araçlarıydı (araç başına 9-10). Far + stop tek mesh, ön + arka
  gece halesi tek mesh; plaka 70 m, jant/krom 140 m ötesinde çizilmiyor → araç başına 5-7.
- Kalan büyük kalem: yol kenarı segmentleri (~18 × 5 çizim) ve kokpit (~23).

## Ham sonuçlar

<!-- Her satır: cihaz modeli + commit + kopyalanan JSON -->

### Birinci şahıs garaj (2026-12-15)

Menüdeki döner tabla yerine birinci şahıs garaj (`src/showroom.js`, `src/garageScene.js`): her araç
kendi bölmesinde, seçili aracın iki yanındaki araçlar da yüklü, yüklü olmayanlar örtü altında.
Ölçüm: Mac, uygulama içi tarayıcı, dev sunucu, 2048×1536 tuval (2x, MSAA). Eski ve yeni garaj aynı
sayfada, GPU 120 kare ısıtıldıktan sonra dönüşümlü 4 × 60 kare; süre `frame()` + `gl.finish()`
(CPU + GPU, eşzamanlı). Isıtmasız ilk turlar 6–9 ms gösterdiği için ısıtma şart.

| | Eski döner tabla | Yeni garaj |
| --- | --- | --- |
| Kare süresi p50 / p90 | 2,0 / 2,1 ms | 2,7 / 2,8–3,1 ms |
| Çizim çağrısı | 33 | 59 |
| Üçgen | 62 bin | 120 bin (yan araç dahil) |

- Garajın kendisi 11 çizim: tekrar eden her şey tek InstancedMesh (döner tablalar, örtüler,
  gölgeler, tavan şeritleri, halka) ya da birleştirilmiş tek mesh (beton gövde, LED'ler, tabelalar).
- Gerçek ışık yalnızca 2 spot (oyuncunun durduğu bölmeler) + 2 yönlü + yarım küre; sayı hiç
  değişmediği için yürürken shader yeniden derlenmez. Gölge haritası yok, temas gölgesi dokuyla.
- Bellekte tutulan araç: masaüstünde 5, telefonda 3 (seçili + iki yanı; önceden 4 / 2). KTX2 ile
  araç başına 4–18 MB GPU belleği.
- Telefonda ölçülmedi.

#### Araç değiştirirken takılma (2026-12-16)

M4, 911 ve Portofino'ya yürürken 90–220 ms'lik kareler (`long-animation-frame`, hepsi garajın
`render` çağrısında). Sebep, bu üç modelin kırılan camı (KHR_materials_transmission): biri
görüşteyken three.js garajı her karede bir kez daha çizer ve o geçiş için her malzemenin ton eşlemesiz
ikinci bir shader'ı gerekir. `compileAsync` bunu derlemediği için araçlar görüşe girdikçe o anda
derleniyordu (M4'e yürürken 20 + 14 program). Garaj artık yoldaki gibi düz cam kullanıyor
(`plainGlass`); görünüş farkı yok denecek kadar az.

| Portofino / 911 önünde | Kırılan cam | Düz cam |
| --- | --- | --- |
| Kare süresi p50 (1080×1664) | 4,1 ms | 1,9–2,0 ms |
| Çizim çağrısı | 83 | 51 |
| Üçgen | 274 bin | 150 bin |

Ayrıca yürüyüş sırasında yükleme yok: yan araçlar varıştan 350 ms sonra, kokpit ve tekrar arabası
(oyunun kendi tuvali) 900 ms sonra iniyor; hızlı geçilen araçlar için hiç inmiyor. Kart üzerine
gelince önden indirme de yürüyüş bitince başlıyor. Soğuk açılıştan sonra 13 araç değişiminde
(31 sn) 50 ms'yi aşan kare yok; 25 ms'yi aşan iki kare var, ikisi de dururken.

### iPhone, MSAA + 1,7x çizim (2026-12-13)

iPhone (414×896 @3x, iOS 18.7, Safari), commit `27a5074`. Şerit çizgileri ve kenarlar basamaklı
göründüğü için MSAA yeniden açıldı; 2x'te ekran kaydı saniyede 42–47 yeni kare gösterdi, telefonlar
1,7x'e indirildi (kayıtta ~57). Bu ölçüm kayıt olmadan: 60 sn'de 33 ms'yi aşan kare yok, ısınma
yok (üç dilim 59,9 / 60 / 59,9), JS karenin %17'si. Kalan tek iş: sürüş başındaki 155 ms
(121 shader programı; bir kısmı menüde önceden derlenebilir).

```json
{"v":1,"at":"2026-12-13T10:48:05.784Z","os":"iOS 18.7","app":"tarayici","screen":"414x896@3","gpu":"Apple GPU","car":"a8","road":"highway","weather":"night","density":"normal","steer":"wheel","online":false,"sec":60,"fps":{"avg":59.9,"low1":47.6,"thirds":[59.9,60,59.9]},"frameMs":{"p50":17,"p95":19,"p99":21,"max":33},"workMs":{"avg":2.9,"p95":6},"hitches":{"over33":0,"over50":0,"over100":0,"startMax":155},"pixelRatio":{"start":1.7,"min":1.7,"end":1.7,"drops":0},"draws":{"avg":48,"max":60},"tris":{"avg":92068,"max":116110},"mem":{"geometries":55,"textures":63,"programs":121,"heapMB":null}}
```

### GPU belleği: araç modelleri ve kokpitler (2026-12-10)

threejs skill (r186 referansları) ile yapılan incelemenin yüksek öncelikli maddeleri. Ölçüm: Mac, uygulama
içi tarayıcı, dev sunucu. WebGL2 `texStorage2D/texImage2D/deleteTexture` çağrıları sayılarak canlı doku
belleği (mipmap dahil) izlendi. Senaryo: 11 aracın her biri replay aracı olarak 2 tur yüklendi, sonra
11 aracın kokpiti sırayla açıldı (her adımda dokular `renderer.initTexture` ile GPU'ya yüklendi).

| Adım | Önce: doku MB / sayı | Sonra: doku MB / sayı |
| --- | --- | --- |
| Replay 1. tur (11 araç) | 160,8 / 123 | 11,9 / 39 |
| Replay 2. tur | 331,8 / 212 | 11,9 / 39 |
| + 11 kokpit | 622,5 / 331 | 46,6 / 55 |
| Son (ilk araca dönüş) | 622,5 / 331 | 19,8 / 47 |

- Değişen araç modeli sahneden çıkarılıyor ama dokusu/geometrisi silinmiyordu (replay, çevrimiçi
  arkadaş arabası; geç gelen eski yüklemeler dahil). `loadExterior` artık `dispose()` döndürüyor
  (`src/disposeObject.js`), tek GLTFLoader paylaşılıyor.
- Kokpit önbelleği sınırsızdı: artık son 2 kabin tutuluyor, eskisi siliniyor (ayna render target
  dokusu korunuyor). Garaj telefonda 4 yerine 2 araç tutuyor.
- `envMapIntensity` r170'te `scene.environment` kullanan malzemelerde yok sayılıyordu (hepsi sahne
  değerinde, garajda 0,55, yolda 0,85 yansıyordu). `src/sceneEnvironment.js` ile artık malzeme değeri ×
  sahne değeri: garajda cam 0,55, krom 0,50, jant 0,41, boya 0,44, mat plastik/lastik 0,14.
- FPS ölçülmedi (tarayıcı paneli gizliyken rAF kısılıyor); değişiklikler kare süresini etkilemiyor,
  kazanç bellek ve telefonda bellek baskısından gelen takılma/çökme riskinde.

### KTX2 dokular (2026-12-10)

Araç GLB'lerindeki dokular WebP'den KTX2'ye (Basis Universal) çevrildi: GPU'da sıkıştırılmış kalıyor
(iPhone'da ASTC, masaüstünde BC7, Android'de ETC2). Renk ve ORM dokuları ETC1S, normal map'ler UASTC.
Araç başına GPU doku belleği (Mac, BC7; iPhone'un ASTC 4x4'ü aynı 8 bit/piksel):

| Araç | Dış model WebP → KTX2 (MB) | Kokpit WebP → KTX2 (MB) |
| --- | --- | --- |
| m4 | 70,8 → 17,7 | 32,4 → 16,1 (kapı atlası WebP kaldı) |
| amg-gt | 33,0 → 8,3 | 11,5 → 2,9 |
| corolla | 26,7 → 6,7 | 41,0 → 10,3 |
| passat-b5 | 16,0 → 4,0 | 11,8 → 3,0 |
| porsche-911 | 11,5 → 3,6 | 5,5 → 1,5 |
| portofino | 5,7 → 1,4 | 22,8 → 5,7 |
| a8 | 2,7 → 0,7 | 18,7 → 4,7 |
| c-class | 5,3 → 1,3 | 14,4 → 3,6 |
| **11 aracın toplamı** | **176,4 → 44,8** | **175,4 → 52,1** |

- Kalite: 188 dokunun her biri eski WebP ile piksel piksel karşılaştırıldı (PSNR, RGB): medyan 39,8 dB,
  en kötü 27,6 dB (c-class kokpit), 4 doku 30 dB altında.
- İndirme boyutu arttı: `public/models` 19 → 24 MB (UASTC normal map'ler büyük). Telefonda bellek
  kazancı bunun karşılığı.
- Kalıcı yükleyici: `src/gltfLoader.js` (Basis dönüştürücü `public/basis/`, three güncellenince yeniden
  kopyalanmalı). Yeni dönüşümler (`npm run car:convert`) KTX2 üretir; eski GLB'ler `npm run car:ktx2`.
- GLB'lerde kalan WebP dokular artık `EXT_texture_webp` uzantısıyla yazılıyor (geçerli glTF).

### Orta öncelikli düzeltmeler (2026-12-10)

Ölçüm: Mac, uygulama içi tarayıcı, dev sunucu; aynı betik eski ve yeni kodla.

| Ne | Önce | Sonra |
| --- | --- | --- |
| Gece → gündüz geçişinde üretilen ortam dokusu (her biri bir PMREM geçişi) | 9 (+ ortada aynısı yeniden) | 4 |
| Geçişte `scene.environment` değişimi (her biri tüm malzemelerde program kontrolü) | 11 | 5 |
| Geçişin ortasında yeni `FogExp2` nesnesi (sisli tüm malzemelerde program kontrolü) | var | yok (yerinde renk/yoğunluk) |
| 10 sn'lik highlight klibi kaydı (600 kare, sürüş sırasında) | 0,89 ms, ~3.700 yeni nesne | 0,41 ms, ilk dolumdan sonra 0 yeni nesne |
| Sürüşte gelen arkadaş/replay aracı: gösterilmeden önce hazır shader | 0/38 malzeme (ilk kare derler) | 34/38 (kalanlar sonradan takılan plaka vb.) |

- MSAA artık güç moduna değil ekrana göre: 2x ve üstü ekranda kapalı. Önce tasarruf modunda açılıp
  normale geçen 2x telefon MSAA ile 2x çözünürlükte çiziyordu.
- **Aralık 2026: MSAA bütün ekranlarda yeniden açık.** Kapalıyken iPhone'da (3x ekran, 2x çizim) şerit
  çizgileri, kaldırım ve aynalar basamaklı görünüp hareket hâlinde titriyordu. Apple GPU'ları MSAA'yı
  karo belleğinde çözdüğü için maliyeti düşük; telefonda FPS göstergesiyle izlenmeli. Şerit çizgileri
  ayrıca en az 1 piksel genişlikte çizilip kenarlarda 1 piksel yumuşuyor (`world.js → softenLineEdges`).
- Trafiğin şerit değiştirme olasılığı saniye başına (1,2/sn); önce kare başına %2'ydi, 30 FPS'te ve
  çevrimiçi 50 ms adımlarda yarıya düşüyordu.
- `roadMat` ve zemin rengindeki gereksiz `needsUpdate` kaldırıldı; geçişteki `sunBlend` nesnesi her
  karede yeniden oluşturulmuyor.

### Three.js sürüm karşılaştırması (18 Aralık 2026, Mac)

Apple M5, Chrome, 896 × 414 yatay görünüm, 1523 × 703 çizim alanı. İki geçici
derlemede aynı yerel oyun kodu ve v3 ölçüm aracı kullanıldı. 3D Passat B5,
gece otobanı, yoğun trafik, dengeli kalite. Test betiği hızı 200 km/sa civarında
tuttu ve çarpışma hasarını devre dışı bıraktı. Her sürüşte 3 sn ısınmanın
ardından 60 sn ölçüldü. Aşağıdaki süreler milisaniye cinsinden geçiş başına
ortalama değerlerdir. CPU süreleri sürücü beklemelerini de içerebilir.

| Sıra | Three.js | FPS | Ana CPU | Ana GPU | Ayna CPU | Ayna GPU | Kare p95 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | r170 | 60 | 1,58 | 3,03 | 1,46 | 0,66 | 18,2 |
| 2 | r184 | 60 | 1,59 | 2,95 | 1,46 | 0,68 | 18,3 |
| 3 | r184 | 60 | 1,69 | 3,29 | 1,54 | 0,65 | 18,3 |
| 4 | r170 | 60 | 1,70 | 2,95 | 1,53 | 0,59 | 18,2 |

Ölçüm pencerelerinde 50 ms üstü kare olmadı. Ana GPU süresindeki fark,
sıra tersine döndüğünde yön değiştirdi. Bu deneyde tutarlı bir hızlanma veya
yavaşlama görülmedi. Telefonun ısı ve pil davranışı ayrıca ölçülmeli.

### 18 Aralık 2026 · v4 görsel karşılaştırma

Yayın dalı gh-pages, 74a2ca5. Detaylı sahil varsayılan, otomatik çözünürlük isteğe bağlı. İki bağlantı da aynı v4 hazırlık kodunu çalıştırır. Bu karşılaştırma yalnızca görsel seçeneklerin etkisini ölçer.

- [Klasik](https://kadirdundar.github.io/TrafficMakasGame/?perf&classic&ab&v=74a2ca5)
- [Detaylı](https://kadirdundar.github.io/TrafficMakasGame/?perf&ab&v=74a2ca5)
- [Detaylı ve otomatik çözünürlük](https://kadirdundar.github.io/TrafficMakasGame/?perf&adaptive&v=74a2ca5)

Aynı tarayıcıda C-Class, gece, normal trafik, dengeli kalite, standart kamera, 3D kokpit ve 60 FPS ile önce klasik sonra detaylı sür. Uygun eşleşme varsa ikinci kartta karşı görünümün sonucu soldadır. Tekrar ederken sırayı ters çevir. v3 iPhone referansı 59,8 FPS, p95 23 ms, ilk üç saniyedeki en uzun kare 649 ms. Yeni startup.prepared ön hazırlığın tamamlanıp tamamlanmadığını, syncWarmMs sürüş başlangıcında shader hazırlık çağrısında geçen süreyi gösterir. Tekrar ölç düğmesiyle devam edilen sürüşlerde yeni bir başlangıç olmayabilir.

Otomatik çözünürlükte ilk 3 saniyeden sonra iki ardışık saniye 54 FPS altında kalırsa çizim genişliği ve yüksekliği bir basamak düşer (%100, %90, %80). Altı ardışık saniye en az 58 FPS ile geçerse bir basamak geri yükselir. Canvas belleği sabittir. Piksel oranı alanı etkin çizim ölçeğini verir. 30 FPS modunda bu değişim kapalıdır.

Yerel tarayıcıda 720 × 280 çevre testi, 250. metre, gece, trafiksiz. Klasik 10 çağrı ve 5.984 üçgen, detaylı 10 çağrı ve 6.148 üçgen. Apple M5 üzerinde geliştirme sürümünde sabit Passat ile 60 saniye, 60 FPS ortalama, 17,6 ms p95, başlangıç 192,2 ms, hazırlık tamamlandı. Bu ölçüm son asfalt ışık ayarından önce alındı. Son ışık ayarı yağmurlu sahnede ayrıca kontrol edildi. Telefon karşılaştırması henüz yapılmadı.
