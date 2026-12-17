const ENTRIES = {
  'hello': 'Merhaba',
  'hi': 'Merhaba',
  'welcome': 'Hoş geldiniz',
  'good morning': 'Günaydın',
  'good evening': 'İyi akşamlar',

  'goodbye': 'Hoşça kal',
  'bye': 'Hoşça kal',
  'see you': 'Görüşürüz',
  'good night': 'İyi geceler',

  'yes': 'Evet',
  'no': 'Hayır',
  'yeah': 'Evet',
  'nope': 'Hayır',

  'thank you': 'Teşekkürler',
  'thanks': 'Teşekkürler',
  'thanks a lot': 'Çok teşekkürler',
  'thank you very much': 'Çok teşekkürler',
  "you're welcome": 'Rica ederim',
  'please': 'Lütfen',

  'sorry': 'Üzgünüm',
  "i'm sorry": 'Üzgünüm',
  'excuse me': 'Affedersiniz',

  'of course': 'Tabii ki',
  'absolutely': 'Kesinlikle',
  'definitely': 'Kesinlikle',
  'got it': 'Anladım',
  'i understand': 'Anlıyorum',

  'great': 'Harika',
  'perfect': 'Mükemmel',

  "let's begin": 'Başlayalım',
  "let's start": 'Başlayalım',
  "let's continue": 'Devam edelim',
  'for example': 'Örneğin',
  "let's see": 'Bakalım',

  // Onay / kabul
  'okay': 'Tamam',
  'ok': 'Tamam',
  'alright': 'Pekâlâ',
  'all right': 'Pekâlâ',
  'sure': 'Tabii',
  'exactly': 'Aynen',
  'agreed': 'Anlaştık',
  'understood': 'Anlaşıldı',
  'i see': 'Anladım',
  'i know': 'Biliyorum',
  "i don't know": 'Bilmiyorum',
  'i agree': 'Katılıyorum',
  'me too': 'Ben de',
  'no problem': 'Sorun değil',
  'never mind': 'Boş ver',
  'no worries': 'Merak etme',

  // Selamlaşma / vedalaşma
  'see you later': 'Sonra görüşürüz',
  'see you soon': 'Yakında görüşürüz',
  'see you tomorrow': 'Yarın görüşürüz',
  'take care': 'Kendine iyi bak',
  'good luck': 'İyi şanslar',

  // Nezaket
  'thanks so much': 'Çok teşekkürler',
  'my pleasure': 'Rica ederim',
  'pardon me': 'Affedersiniz',
  'forgive me': 'Beni affet',

  // Tepki / ünlem
  'wow': 'Vay canına',
  'oh my god': 'Aman Tanrım',
  'oh no': 'Olamaz',
  'congratulations': 'Tebrikler',
  'congrats': 'Tebrikler',
  'well done': 'Aferin',
  'good job': 'Aferin',
  'awesome': 'Harika',
  'amazing': 'İnanılmaz',
  'incredible': 'İnanılmaz',
  'damn': 'Lanet olsun',

  // Komut / kısa replikler
  'wait': 'Bekle',
  'wait a minute': 'Bir dakika',
  'hold on': 'Bekle',
  'come on': 'Hadi',
  "let's go": 'Hadi gidelim',
  'be careful': 'Dikkatli ol',
  'watch out': 'Dikkat et',
  'calm down': 'Sakin ol',
  'hurry up': 'Acele et',
  'stop': 'Dur',
  'help me': 'Bana yardım et',
  'follow me': 'Beni takip et',
  'trust me': 'Bana güven',
  'listen to me': 'Beni dinle',
  'look at me': 'Bana bak',
  'shut up': 'Kapa çeneni',
  'leave me alone': 'Beni yalnız bırak',

  // Duygu
  'i love you': 'Seni seviyorum',
  'i miss you': 'Seni özledim',
  'i promise': 'Söz veriyorum',
};

function normalize(s) {
  return s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').toLowerCase().trim();
}

export function lookupDictionary(text) {
  if (!text) return null;
  const raw = text.trim();
  if (!raw) return null;

  if (raw.endsWith('?')) return null;

  const punctMatch = raw.match(/[.!]+$/);
  const trailing = punctMatch ? punctMatch[0] : '';
  const body = raw.replace(/[.!]+$/, '').trim();
  if (!body) return null;

  const key = normalize(body);
  const value = ENTRIES[key];
  if (value === undefined) return null;

  return value + trailing;
}

export function dictionarySize() {
  return Object.keys(ENTRIES).length;
}
