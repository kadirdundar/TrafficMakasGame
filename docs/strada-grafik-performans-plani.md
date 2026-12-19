# TrafficMakasGame grafik ve performans planı

18 Aralık 2026 · Yerel sürüm `d1ef545` · Teknik inceleme ve deney tasarımı

**İlk hedef** yoğun gece trafiğinde kare sürelerini ölçmek ve yol kenarına daha fazla görsel derinlik kazandırmak. İlk görsel deneme sahil yolunun tek bir bölümünde yapılacak. Oyuncunun aracı, trafik silüetleri, şeritler ve tabelalar aynı netlikte kalacak.

[Ölçüm kaydındaki](performans-olcum.md) 13 Aralık testi eski bir sürüme (27a5074) ait. 414 × 896 ekranda A8 ile normal gece trafiğinde 59,9 FPS, %1 düşük 47,6 FPS, p95 19 ms, ortalama 48 çizim ve 92.068 üçgen ölçülmüş. İlk üç saniyede en uzun kare 155 ms. Güncel yoğun trafik için yeniden ölçüm gerekiyor. 60 FPS sınırında iki oyunun aynı FPS vermesi GPU'da ne kadar kapasite kaldığını göstermez.

## Kaynak kodu eşleştirmesi

[Strada](https://github.com/Leonxlnx/Strada) ana dalında okunan fonksiyonlar aşağıda. Bağlantılar hareketli dalı gösterir. Satırlar değişirse fonksiyon adını ara. Sağ sütundaki deneyler TrafficMakasGame için öneridir. İki oyun aynı cihazda kıyaslanmadı.

### [fidelity.js](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js) — Kalite kararları

| Strada | Yerel karşılık | Uygulama kararı |
|---|---|---|
| [preset, profiles](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js#L3-L19) altı profilde görüş, bitki yoğunluğu ve efekt boyutlarını ayrı tanımlıyor. | [POWER_MODES](../src/game/constants.js#L98) ve [setPowerMode](../src/main.js#L532) FPS ve DPR'ı birlikte seçiyor. | 60 ve 30 FPS seçeneklerini koru. Deneyde çevre detayı ve iç çözünürlük bağımsız değişsin. Altı menü seçeneği eklemeye gerek yok. |
| [pixelBudget](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js#L20-L31) sürüşte ölçeği sınırlıyor, park halinde profil tavanına dönüyor. | [startPixelRatio ve measureFrameRate](../src/main.js#L833) sabit ölçek kullanıyor. | Önce sabit ölçeklerle maliyet eğrisi çıkar. Tek bir yavaş kareye göre ölçek değiştirme. |
| [renderPixelCap ve screenScale](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js#L34-L45) elde kullanılan cihazlarda Auto için 1,28 MP, Low için 0,96 MP sınırı uyguluyor. | [drawPixelRatio](../src/main.js#L49) ve [bindEvents içindeki resize](../src/game/menuUI.js#L30) | Başlangıç, mod değişimi ve ekran döndürmede gerçek viewport üzerinden aynı bütçe hesabını kullan. |
| [effectPlan](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js#L50-L57) atmosfer, gölge atlası ve araç yansıması için farklı maliyetler seçiyor. | [setEnvironment ve setBlendEnvironment](../src/world.js#L2657), [shadePavement](../src/roadSurface.js#L105) | Önce mevcut hava dokusunu ve asfalt maskesini kullan. Yeni gölge atlası veya küp kamera eklemek ek çizim gerektirir. |
| [reflectionSchedule](https://github.com/Leonxlnx/Strada/blob/main/src/fidelity.js#L63) mesafe, yön, son güncellemeden beri geçen kare ve gölge işine göre yol ve boya yansımasını zamanlıyor. | [renderRearMirror](../src/cockpit.js#L884) ve [animate](../src/main.js#L856) | Yalnızca ek görsel efektleri farklı karelere dağıt. Arkadan yaklaşan araçların görünürlüğünü koru. |

### [renderer.js](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js) — Bir karenin maliyeti

| Strada | Yerel karşılık ve sonuç |
|---|---|
| [setFidelity ve resize](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L266-L311) profil değişiminde çevreyi yapılandırıyor. İç hedefle çıkış boyutlarını ayırıyor. Hedefler yeniden boyutlanıyor, optik geçmişi geçersiz kılınıyor. Low profili yeniden yapılandırma dışında kalıyor. | [main.js](../src/main.js#L83) MSAA açıkken doğrudan ekrana çiziyor. Strada'nın canvas MSAA ayarı kapalı. Yalnızca MSAA'yı kapatmak şeritlerdeki basamaklanmayı geri getirebilir. Sabit dış canvas ve ayrı iç hedef bizim deneyimiz olacak. |
| [stream](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L312-L329) 80 metrelik bölüm değişmedikçe normalde erken dönüyor. Pencere dışını temizliyor, yeni statik parçaların matrislerini sabitliyor. | [buildRoadsideScenery](../src/world.js#L1794) ve [update](../src/world.js#L2757) oyuncuya göre kayan parçaları tekrar kullanıyor. Hareketli segmentlerin matris güncellemesini kapatmak konumları bozar. Sadece sabit dekor seçimini bölüm geçişine taşı. |
| [visible](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L330-L346) uzak panel ve korkuluklarda çizilen indeks aralığını azaltıyor. [draw](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L646-L667) ana kamera için görünürlüğü tekrar kuruyor. | [DrawBatcher.update](../src/drawBatcher.js#L136) çok sayıda nesneyi ortak geometriyle çiziyor. Paylaşılan geometride drawRange değiştirmek yakındaki kopyayı da etkileyebilir. İki ayrı geometri grubu kullan, görünürlüğü grup bazında değiştir. |
| [shadow, reflections ve mirror](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L484-L561) gölge işini bölüyor, olağan güncellemede küpün bir yüzünü çiziyor. Zorunlu yenilemede veya 10 m üzerindeki farkta tüm küpü güncelliyor. Islak yol için uygun durumlarda ekranın yalnız gerekli satırlarını çiziyor. | [pavementMask](../src/roadSurface.js#L25) ve [createEnvironmentTexture](../src/world.js#L241) ile mevcut yüzeylerden yararlan. Islak asfaltta önce su maskesi ve ışık kontrastını ayarla. Tam sahne yansımasını sonraya bırak. |
| [draw](https://github.com/Leonxlnx/Strada/blob/main/src/renderer.js#L612-L645) içindeki mirror(d) yol yüzeyine, cockpit.reflect ise kabin aynalarına ait. | [renderRearMirror](../src/cockpit.js#L884) dış kamerada atlanıyor. 3D kabin GPU dokusunu doğrudan kullanıyor. 2D kabin pikselleri CPU'ya okuyup çeviriyor. Önce iki yolu ayrı ölç. |

### [route.js](https://github.com/Leonxlnx/Strada/blob/main/src/route.js) — Yol ve çevre

| Strada | Yerel karşılık ve sonuç |
|---|---|
| [sampleSpline ve buildPath](https://github.com/Leonxlnx/Strada/blob/main/src/route.js#L70-L116) sabit tohumla yol yönü ve yüksekliğini örnekliyor, eğim ve eğriliği dizilere çıkarıyor. get komşu örnekleri harmanlıyor. | [evalRoadProfile ve evalRoadCenterX](../src/world.js#L1209), [coastalProfileDistance](../src/coastalRoute.js#L18). update zaten kare içinde aynı z değerlerini önbelleğe alıyor. Ön hesaplamayı ancak profil hesabı pahalı çıkarsa dene. |
| [roadPoint, direction ve sidePoint](https://github.com/Leonxlnx/Strada/blob/main/src/route.js#L117-L130) mesafe ve yanal ofsetten konum ve yön üretiyor. | [getCurveOffsetAtZ, getCurveSlopeAtZ ve getCurveYawAtZ](../src/world.js#L1305) ile [getElevationSlopeAtZ](../src/world.js#L1189). Dekoru aynı koordinat sistemine bağla. Yeni bir fizik rotası oluşturma. |
| [terrainHeight, groundPoint ve tunnelShade](https://github.com/Leonxlnx/Strada/blob/main/src/route.js#L147-L240) araziyi konuma göre çeşitlendiriyor ve tünel sınırını yumuşatıyor. | [getZoneAt](../src/world.js#L213), [paintCoast](../src/coastalRoute.js#L77) ve [setBlendEnvironment](../src/world.js#L2714). Sahil silüetinde mesafeye bağlı ton farkı ve deterministik çeşitlilik uygula. Tünel ışığını ayrı deneyde değiştir. |

Rota matematiği ile çevre yükleme farklı işler. Worker kullanımı [proje açıklamasında](https://github.com/Leonxlnx/Strada#editing-the-world) belirtiliyor. İncelenen üç dosyada karar noktası renderer.stream. Worker içindeki üretim süresi ve buraya taşınabilecek iş miktarı ölçülmedi.

## Uygulama sırası ve karar eşikleri

Aşağıdaki eşikler ilk deney için öneridir. Her değişiklik ayrı açılıp kapatılabilmeli. Kontrol sürümü mevcut davranışı korur.

### 1 · Ölçüm altyapısı

- [PerfProbe.frame ve mirrorPass](../src/perfProbe.js#L75) raporuna ana geçiş, ayna, dünya güncellemesi ve 2D piksel okuma sürelerini ayrı ekle. CPU tarafındaki beklemeyi GPU süresi olarak etiketleme. WebGL2 zamanlayıcı sorgusu destekleniyorsa geçişleri çakıştırmadan örnekle, sonucu sonraki karelerde oku, geçersiz ölçümleri at. Desteksiz cihazda GPU alanını boş göster.
- [settingsKey](../src/perfComparison.js#L5) başlangıç, minimum ve son DPR değerlerini anahtara katıyor. Bu yüzden farklı ölçeklerdeki deneyler otomatik eşleşmez. Mevcut geçmişi koru. Deneyler için ayrı bir eşleme ekle. Yalnız test edilen değişken farklı olabilir. Profil, iç piksel sayısı, ölçek değişim sayısı ve her kademede geçirilen süre raporda kalsın.
- [warmCoveredRoadNow](../src/main.js#L624) ile ilk sürüşü ayrı zamanla. Eski 155 ms zirve tekrar ederse program derleme, doku yükleme ve ilk ayna geçişini ayır. Ölçmeden ek ön derleme yapma.

### 2 · En ucuz görsel deneme

Sahil bölümünde aynı yol uzunluğuna yakın korkuluk ve reflektörler, orta mesafede sade silüetler, uzakta düşük kontrastlı kıyı katmanı yerleştir. Mevcut atlası ve materyali paylaş. Dekor varyantını mutlak segment kimliğinden seç. Yakın ve uzak geçiş için ilk denemede 110 m ve 130 m kullan. Arada önceki seçimi koru. Ana kamera ve ayna katmanlarını ayır. Yol çizgileri, bariyer çarpışması ve trafik konumları değişmesin.

Aynı konumda gündüz, gece ve yağmur görüntülerini yan yana karşılaştır. 200 km/sa geçişte ani belirme, tekrarda yer değiştirme veya tabela okunurluğu kaybı varsa geri al. Yeni çizim sayısını ve üçgen farkını bölge bazında raporla.

### 3 · Ölçüme göre tek dal seç

| Bulgular | Sonraki deney | Vazgeçme koşulu |
|---|---|---|
| 2D ayna karelerinde CPU beklemesi belirgin | Önce aynı 2D görünümde yalnız okuma ve kopyalamayı tanılama amacıyla atla. Sonra GPU üzerinde aynayı maskeleyerek birleştirmeyi dene. | Ters görüntü, kör nokta, ek gecikme veya p95 kazancı yoksa eski akışa dön. |
| Daha az piksel yoğun trafikte p95 veya GPU süresini düşürüyor | Sürüş başlangıcında sabit 1,7× ve 1,4× karşılaştır. Sonra gerekirse iç hedef deneyi yap. | Ek tam ekran geçişi, bellek veya netlik kaybı kazancı siliyorsa sabit profilde kal. |
| Dünya güncellemesi virajlarda pahalı | Profil örneklemesini, vertex yazımını ve GPU yüklemesini ayrı zamanla. Yalnız örnekleme pahalıysa mesafe tablosu dene. | Pist döngüsü, sahil geçişi veya replay saparsa geri al. Vertex aktarımı baskınsa tabloyu ertele. |
| Yalnız yeni dekor üretiminde sıçrama var | Sabit tohumlu dekor verisini ilerideki bölümler için worker'da hazırla. Ana iş parçacığında küçük yüklemelere böl. | Aktarım ve GPU yüklemesi toplam sıçramayı azaltmıyorsa havuzu koru. |

**Piksel hesabı.** İlk deneyde taban DPR = min(cihaz DPR, mod sınırı, √(piksel bütçesi / (genişlik × yükseklik))). İç ölçek bunun üzerine uygulanır. 414 × 896 ve 1,7× yaklaşık 1,07 MP üretir. 1,28 MP tavanı tek başına burada hiçbir şeyi değiştirmez. 1,4× yaklaşık 0,73 MP üretir. Bu %32 daha az piksel demektir. FPS kazancı ölçümle belirlenir.

**Adaptif deneme.** Önce tam ölçekte ara hedefin kendi maliyetini doğrudan çizimle kıyasla. Dış canvas sabit kalsın. İç hedefte önceden ayrılmış alanın yalnız kullanılan bölümünü çiz ve doğru UV ile ekrana aktar. HUD çözünürlüğünü koru. 60 FPS modunda örnek başlangıç kuralı olarak iki ardışık 1 saniyelik pencerede p95 20 ms üstündeyse bir kademe düş, beş pencere 18 ms altındaysa bir kademe yükselt. İlk üç saniye, duraklama ve ekran dönüşünü hariç tut. 30 FPS moduna bu eşikleri uygulama. Zamansal filtreyi ayrı deneyde değerlendir. Kamera değişimi ve replay sıçramasında geçmişi temizle, hızlı makasta araç kenarlarında iz ara.

## Doğrulama ve kabul

1. Aynı telefon, tarayıcı, ekran yönü ve güç modunda A8 ile çevrimdışı çalış. Normal gece trafiğini referans, yoğun gece trafiğini ana senaryo seç. Sahil ve yağmur stres testlerini ayrı tut. Her varyant için üç kez 3 sn ısınma + 60 sn ölçüm al. A/B sırasını değiştir, başlangıç sıcaklığını eşleştir.
2. [Mevcut protokoldeki](performans-olcum.md) bölge süresi ve görünür araç toleranslarını koru. 2D, 3D ve dış kamera raporlarını ayrı değerlendir. Aynı kamera içinde kontrol ve adayın üç koşu medyanını karşılaştır.
3. Görsel değişiklikte p95 artışı en fazla 1 ms, %1 düşük FPS kaybı en fazla %5 olsun. 50 ms üzeri kareler artmasın. Optimizasyon için ayrıca hedeflenen geçişte en az %10 süre kazancı veya tekrarlanabilir takılma azalması ara. Ölçüm saçılımı farktan büyükse sonuç belirsizdir.
4. Ekran döndürme, menüye dönüş, araç değişimi, geri sarma, tünel girişi ve pist tur sınırını kontrol et. Üç tekrar boyunca geometri ve doku sayıları sürekli büyümemeli. Koşullar sağlanmazsa yalnız deney bayrağını kapat.
5. Regresyon başlangıcı için `node --test tests/perfComparison.test.js tests/coastalRoute.test.js` çalıştır. Yeni testlerde DPR sınırı, yön değişimi, kademe salınımı, eşleme anahtarı ve yakın/uzak geometri paylaşımını kapsa.
