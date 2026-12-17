# SRT/VTT Translator (Node.js + Express + HTML)

`.srt` ve `.vtt` altyazı dosyalarını cümle bazında birleştirip biçimlendirme etiketlerini koruyarak Türkçeye çevirmek, yan yana karşılaştırmak ve zaman damgalarına oranla yeniden bölmek için hazırlanmış yerel web uygulamasıdır.

## Özellikler

- **Altyazı Ayrıştırma & Cümle Birleştirme (`lib/parser.js`, `lib/merger.js`):** Zaman damgalı blokları cümle sınırlarına göre `[2-3-4]` biçiminde gruplar, çeviri sonrasında orijinal zaman dilimlerine orantılı şekilde geri böler (`v1 → v2 → v3 → v4 → v5`).
- **Biçimlendirme Etiketi Koruması (`lib/formatTags.js`):** `<i>`, `{...}`, `♪` gibi etiketleri yer tutucularla koruyup çeviri sonrasında yerine koyar.
- **Sözlük & Önbellek (`lib/dictionary.js`, `lib/translator.js`):** Sık geçen kısa ifadeleri sözlükten, tekrar eden cümleleri oturum önbelleğinden çevirir.
- **İsteğe Bağlı Whisper Bağlam Düzeltme (`v2 → v2c`):** Konuşmadan metne aktarılan altyazılardaki olası yazım/homofon hatalarını çeviri öncesi bağlamla düzeltme akışı.
- **Web Arayüzü (`public/`):** Sürükle-bırak yükleme, iş kuyruğu, duraklat/devam et, klasörleme, toplu ZIP dışa aktarma, açık/koyu tema ve yan yana (`v2 ↔ v2c`, `v2 ↔ v3`, `v1 ↔ v5`) karşılaştırma görüntüleyicisi.

## LLM Sağlayıcısı Bağlama

Bu sürümde herhangi bir gömülü CLI veya API anahtarı bulunmaz. Çeviri motorunu kendi seçtiğiniz model API'siyle (OpenAI, Gemini, Ollama, Anthropic vb.) çalıştırmak için [`lib/translator.js`](lib/translator.js) içindeki `setLLMProvider()` veya `runLLM()` fonksiyonuna kendi sağlayıcınızı bağlayabilirsiniz:

```js
import { setLLMProvider } from './lib/translator.js';

setLLMProvider(async (prompt, systemPrompt) => {
  // Kendi model API çağrınızı buraya ekleyin
  return {
    text: '...',
    usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, costUsd: 0 },
  };
});
```

## Kurulum ve Çalıştırma

```bash
npm install
npm start
```

Sunucu varsayılan olarak `http://localhost:3737` adresinde başlar (`PORT` ortam değişkeniyle değiştirilebilir). Windows'ta [`baslat.bat`](baslat.bat) ve [`durdur.bat`](durdur.bat) dosyaları da kullanılabilir.
