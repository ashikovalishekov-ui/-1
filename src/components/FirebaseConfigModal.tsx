import { useState } from 'react';
import {
  clearSavedFirebaseConfig,
  getActiveFirebaseConfig,
  saveFirebaseConfig,
} from '../firebase/config';
import type { FirebaseConfigData } from '../types/game';
import { retroAudio } from '../audio/retroAudio';

interface FirebaseConfigModalProps {
  onClose: () => void;
  onConfigured: () => void;
}

const SAMPLE_RTDB_RULES = `{
  "rules": {
    "users": {
      ".indexOn": ["emailLower"],
      ".read": "auth != null",
      "$uid": {
        ".write": "auth != null && (auth.uid === $uid || root.child('users/' + $uid).exists())"
      }
    },
    "challenges": {
      "$uid": {
        ".read": "auth != null && auth.uid === $uid",
        "$cid": {
          ".read": "auth != null",
          ".write": "auth != null"
        }
      }
    },
    "matches": {
      "$matchId": {
        ".read": "auth != null",
        ".write": "auth != null"
      }
    }
  }
}`;

export function FirebaseConfigModal({ onClose, onConfigured }: FirebaseConfigModalProps) {
  const existing = getActiveFirebaseConfig();
  const [jsonInput, setJsonInput] = useState(
    existing ? JSON.stringify(existing, null, 2) : ''
  );
  const [error, setError] = useState('');
  const [copiedRules, setCopiedRules] = useState(false);

  const handleSave = async () => {
    retroAudio.play('click');
    setError('');
    try {
      // Allow pasting either strict JSON or JS object snippet from Firebase Console
      const cleaned = jsonInput
        .trim()
        .replace(/const\s+firebaseConfig\s*=\s*/, '')
        .replace(/;$/, '')
        .replace(/([{,]\s*)([a-zA-Z0-9_]+)\s*:/g, '$1"$2":')
        .replace(/'/g, '"')
        .replace(/,\s*}/g, '}');

      const parsed = JSON.parse(cleaned) as Partial<FirebaseConfigData>;
      if (!parsed.apiKey || !parsed.databaseURL || !parsed.projectId) {
        setError("apiKey, databaseURL (Realtime Database!) va projectId bo'lishi shart.");
        return;
      }

      await saveFirebaseConfig({
        apiKey: parsed.apiKey,
        authDomain: parsed.authDomain || `${parsed.projectId}.firebaseapp.com`,
        databaseURL: parsed.databaseURL,
        projectId: parsed.projectId,
        storageBucket: parsed.storageBucket || '',
        messagingSenderId: parsed.messagingSenderId || '',
        appId: parsed.appId || '',
      });
      onConfigured();
      onClose();
    } catch {
      setError("JSON formati noto'g'ri. Firebase Console'dan firebaseConfig obyektini ko'chirib qo'ying.");
    }
  };

  const handleClear = async () => {
    retroAudio.play('click');
    await clearSavedFirebaseConfig();
    setJsonInput('');
    onConfigured();
  };

  const handleCopyRules = () => {
    retroAudio.play('click');
    navigator.clipboard.writeText(SAMPLE_RTDB_RULES).catch(() => {});
    setCopiedRules(true);
    setTimeout(() => setCopiedRules(false), 2000);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 1000,
        background: 'rgba(3, 6, 18, 0.88)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div className="retro-box" style={{ maxWidth: 660, width: '100%', padding: 20, maxHeight: '92vh', overflowY: 'auto' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
          <h2 className="pixel-title" style={{ margin: 0, fontSize: 13, color: 'var(--neon-cyan)' }}>
            SYSTEM CONFIG // FIREBASE RTDB & AUTH
          </h2>
          <button className="retro-btn retro-btn-dark" onClick={onClose}>
            X
          </button>
        </div>

        <p style={{ margin: '0 0 10px', color: 'var(--text-dim)', fontSize: 19 }}>
          P2P onlayn o&apos;yin uchun Firebase Console&apos;dan <strong>Authentication (Email/Password)</strong> va{' '}
          <strong>Realtime Database (RTDB)</strong> yoqing, so&apos;ng <code>firebaseConfig</code> ni shu yerga joylashtiring
          (yoki loyihadagi <code>.env</code> fayliga yozing).
        </p>

        <textarea
          className="retro-input"
          rows={8}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          placeholder={`{\n  "apiKey": "...",\n  "authDomain": "...",\n  "databaseURL": "https://...-default-rtdb.firebaseio.com",\n  "projectId": "...",\n  "appId": "..."\n}`}
          style={{ fontSize: 17, fontFamily: 'monospace' }}
        />

        {error && (
          <div style={{ color: 'var(--neon-red)', marginTop: 8, fontSize: 19 }}>
            [ERR] {error}
          </div>
        )}

        <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
          <button className="retro-btn retro-btn-green" onClick={handleSave}>
            SAQLASH VA ULASH
          </button>
          <button className="retro-btn retro-btn-danger" onClick={handleClear}>
            TOZALASH
          </button>
        </div>

        <div className="retro-inset" style={{ marginTop: 18, padding: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <span className="pixel-title" style={{ fontSize: 10, color: 'var(--neon-amber)' }}>
              TAVSIYA ETILGAN RTDB QOIDALARI (RULES)
            </span>
            <button className="retro-btn retro-btn-amber" onClick={handleCopyRules}>
              {copiedRules ? 'NUSXALANDI!' : 'NUSXA OLISH'}
            </button>
          </div>
          <pre
            style={{
              margin: 0,
              fontSize: 13,
              color: '#94a3b8',
              overflowX: 'auto',
              fontFamily: 'monospace',
            }}
          >
            {SAMPLE_RTDB_RULES}
          </pre>
        </div>
      </div>
    </div>
  );
}
