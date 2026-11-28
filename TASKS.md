# Görevler

Sırayla yapılacak işler. Her satıra bir görev yaz; en üstteki ilk alınır.
Ayrıntı gerekiyorsa maddenin altına girintili notlar ekle.
Claude `/siradaki` ile ilk Todo maddesini alır, bitirince Done'a taşır.
Tümünü sırayla yaptırmak için `/loop /siradaki` kullan.

## Todo

## In progress

## Blocked

## Done
- [x] Şuan oyun çok kasıyor gibi performans olarak özellikle trafiğe girince bu durumu nasıl optimize ederiz (2026-11-28)
  - Makas/lastik sesleri artık önceden üretilip tekrar çalınıyor (makas başına 2-3 ms + ~200 KB bellek gitti) (src/audio.js)
  - Uyarlamalı çözünürlük trafikle inip çıkmıyor: 54 FPS altında düşer, 12 sn akıcıysa çıkar, başarısız çıkış tavan olur, tutan ölçek hatırlanır (src/main.js)
  - Sürüş HUD'unda bulanık cam (backdrop-filter) kapalı (src/style.css); aynada trafik hafif modelden çiziliyor (ayna üçgeni yarıya indi)
  - Ayrıntılar ve kalan adaylar: docs/performans-olcum.md → "Trafikte kasma"
- [x] Oyun içerisindeki para kazanma ile araç alma özellik ekleme gibi şeyleri optimize et sanki birisi 0 tl ile oyuna başlıyor gibi bu kadar kolay olmasın bir şeyler yapmak ki kişiler oyunda daha fazla kalsın. (2026-11-22)
  - 0 parayla başlangıç, kazanç yarıya indi, araçlar 2-3 kat, yükseltme/parçalar ~2 kat pahalı (src/progression/config.js, car.js fiyatları)
  - Günlük giriş ödülü serisi (250 → 1.500) ve günde 3 görev + hepsine bonus; ana ekranda görev kutusu, kaza kartında kazanılan para (src/progression/daily.js, dailyUI.js)
  - Kayıt sıfırlandı (otoban_profile_v2; eski kayıt silinmedi). Test parası yalnızca adrese ?test eklenince, ayrı kayıtta
- [x] Oyunun performansını arttırmak için yapılabilecek bir şey var mı ? Daha az güç harcamasını sağlayacak şeyler (2026-11-22)
  - Oyun ve garaj en fazla 60 FPS çiziyor (120 Hz ekranlarda iş yarıya iner); Ayarlar → Performans → Pil Tasarrufu: 30 FPS + 1,25x çözünürlük (src/frameCap.js)
- [x] Oyunu app store'a yükleyeceğimizi düşünürsek neler çıkarmamız lazım, örneğin araba markaları ve çizimlerin lisansına gerek olmadığını düşünüyorum markaları başkalaştırıp modelleri o şekilde kullanırız. Bu gibi gereksinimlerin planın olduğu bir dosya oluştur. Ayrıca oyuna farklı neler eklenmesi gerektiğine dair de bilgiler ver. (2026-11-22)
  - Plan: docs/APP-STORE-PLANI.md (lisanslar, marka temizliği, Apple gereksinimleri, kontrol listesi, eklenecekler)
- [x] araç kamerası değişirken üçüncü seçenek dıştan görünüm olsun (2026-11-22)
  - Sıra: Standart → Tam Kabin → Dış Kamera → Yakın Sürüş (kamera butonu, C tuşu ve Ayarlar)
- [x] mercedes araçların birinde ayak koyma yerinde beyaz renkte bir şey var.bu olmasın dikkat çekmemesi için buralar koyu renkte olsun (2026-11-22)
  - C 200'ün pedalları (dokusu kaybolmuş, neredeyse beyaz) koyu mat kauçuk rengine çekildi; yeni cockpit.meshColors ayarı (src/cockpit3d.js)
- [x] sürdüğüm aracın farlarının(sağ sol) birleştiği yer yolda çok belirgin gerçekte böyle değil. daha gerçekci olsun (2026-11-21)
  - Far ışığı deseninde sol/sağ menzil farkı ortada keskin çizgi yerine yumuşak geçişle karışıyor (src/world.js)
- [x] mercedes aracının içerisinde ekran boş duruyor buraya default bir şey yapalım (2026-11-21)
  - C 200'ün orta MBUX ekranına ana ekran: saat, rota haritası + hız, radyo, Navigasyon/Telefon/Araç kutucukları, klima (src/cars/c-class/screen.js)
- [x] arabanın iç ambiyans ışığı daha gerçekci dursun ve default olarak kırmızı renk olsun (2026-11-21)
  - Varsayılan Sport Kırmızı, seçim kaydediliyor; LED şerit ince ışık kılavuzu + yumuşak hâle, gündüz sönük gece parlak (src/cockpit3d.js)
