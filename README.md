# PING PONG '94 // P2P Virtual Stol Tennisi

Vite + React + TypeScript + Three.js + Firebase (Auth & Realtime Database) + WebRTC asosida qurilgan 90-yillar retro arkada uslubidagi 3D P2P stol tennisi o'yini.

## Imkoniyatlar
- **WebRTC P2P DataChannel**: Past kechikishli real vaqt rejimida to'p va raketka sinxronizatsiyasi (`fast` unordered va `reliable` ordered kanallar).
- **Firebase Auth + RTDB**:
  - Email/Parol va Google orqali ro'yxatdan o'tish va kirish.
  - Real vaqtda `ONLINE` / `OFFLINE` holat (`onDisconnect` bilan).
  - **Email orqali raqib qidirish** va to'g'ridan-to'g'ri o'yinga chaqirish (`Challenge` / `Accept` / `Decline`).
- **Real ITTF Qoidalari**:
  - 11 ochkogacha partiya, kamida 2 ochko farq.
  - `10-10 (DEUCE)` holatida servis har 1 ochkoda almashadi (oddiy holatda har 2 ochkoda).
  - Servisda to'p avval o'z stolingizga, so'ng to'r ustidan o'tib raqib stoliga tegishi shart.
  - `LET` servis (to'p to'rga tegib raqib stoliga tushsa qayta servis).
  - `Volley` qoidabuzarligi (stolga sakramasdan to'pni urish taqiqlanadi).
- **Ikkala tomonga ko'rinadigan hisob**:
  - Yuqori retro LED panelda ham, 3D arena ichidagi ikki tomonlama 3D LED tablo ustunida ham jonli hisob, partiyalar va servis belgisi ko'rinadi.
- **90-yillar Retro Dizayn**: CRT scanline effekti, piksel shriftlar, neon arkada stoli va Web Audio API retro sintezator tovushlari.
- **CPU '94 AI rejimi**: Firebase ulamasdan ham darhol 3D mashq o'yinini boshlash mumkin.

## Ishga tushirish
```bash
npm install
cp .env.example .env
# .env fayliga Firebase ma'lumotlaringizni yozing (yoki UI ichidagi SYSTEM CONFIG tugmasidan kiriting)
npm run dev
```

## Firebase sozlash
1. Firebase Console'da yangi loyiha yarating.
2. **Authentication** -> **Sign-in method** -> `Email/Password` (va xohlasangiz `Google`) ni yoqing.
3. **Realtime Database** yarating va `SYSTEM CONFIG` modalida ko'rsatilgan qoidalarni (`Rules`) qo'llang (shu jumladan `users/.indexOn: ["emailLower"]`).
4. `.env` faylini to'ldiring yoki brauzerda **SYSTEM CONFIG** tugmasi orqali `firebaseConfig` JSON'ni joylashtiring.
