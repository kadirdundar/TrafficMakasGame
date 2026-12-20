# Direksiyonu Blender'da aynı üçgen bütçesiyle yeniden kurmak

Kokpitin genel sadeleştirmesi (12 mm hata) direksiyonu köşeli bırakıyorsa, üçgen sayısını artırmadan
şöyle düzeltilir (ilk kez AMG GT için yapıldı: 2.268 → 2.208 üçgen):

1. Direksiyonu sadeleştirmeden bir kokpit üret (geçici klasöre; `convert.mjs`'e geçici olarak
   `simplify.excludeNodes: ['steering_wheel']` ekle):

   ```bash
   node tools/convert-car.mjs amg-gt --cockpit-only --out /tmp/amg
   ```

2. Detaylı direksiyonu Blender'ın okuyabileceği düz GLB'ye çıkar (göbek noktasına göre, metre):

   ```bash
   node tools/blender/wheel-export.mjs /tmp/amg/amg-gt-cockpit.glb /tmp/amg/wheel-hi.glb
   ```

3. Blender'da yeniden kur. Betik, sürücünün hiçbir koltuk ayarından ve direksiyonun hiçbir açısından
   göremediği yüzleri siler, kalanı parça başına verilen üçgen bütçesine indirir, sonra normalleri ve
   pişmiş gölgeyi detaylı parçadan aktarır. Bütçe anahtarları parça sırasıdır (`00` simit + göbek).
   Göz noktaları ve direksiyon ekseni betiğin başında, AMG GT'ye göre yazılı; başka araçta
   `cockpit.eye` / `steering.pivot` / `steering.axis` değerlerine göre değiştir.

   ```bash
   blender -b --factory-startup --python tools/blender/wheel-retopo.py -- /tmp/amg/wheel-hi.glb /tmp/amg/wheel-low.glb '{"00":1150,"01":220,"02":230,"03":200,"04":60,"05":60,"06":60,"07":70,"08":60,"09":60,"10":40}'
   ```

4. Yeni direksiyonu oyundaki kokpit dosyasına koy (diğer parçalara dokunmaz), sonra `car.js` içindeki
   `?v=` değerini dosyanın SHA-256'sının ilk 10 hanesiyle güncelle:

   ```bash
   node tools/blender/wheel-swap.mjs /tmp/amg/wheel-low.glb public/models/amg-gt-cockpit.glb public/models/amg-gt-cockpit.glb
   ```
