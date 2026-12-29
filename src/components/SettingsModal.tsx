import { useEffect, useState } from 'react';
import { DEFAULT_SETTINGS, type TravelSettings } from '../types/domain';
import { IconCheck, IconClose, IconSettings } from './Icons';

interface SettingsModalProps {
  open: boolean;
  settings: TravelSettings;
  onSaveSettings: (next: TravelSettings) => void;
  onClose: () => void;
}

export function SettingsModal({ open, settings, onSaveSettings, onClose }: SettingsModalProps) {
  const [walk, setWalk] = useState(String(settings.speedsKmh.walk));
  const [bicycle, setBicycle] = useState(String(settings.speedsKmh.bicycle));
  const [car, setCar] = useState(String(settings.speedsKmh.car));
  const [detour, setDetour] = useState(String(settings.detourFactor));
  const [buffer, setBuffer] = useState(String(settings.prepBufferMin));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setWalk(String(settings.speedsKmh.walk));
      setBicycle(String(settings.speedsKmh.bicycle));
      setCar(String(settings.speedsKmh.car));
      setDetour(String(settings.detourFactor));
      setBuffer(String(settings.prepBufferMin));
      setError(null);
    }
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleReset = () => {
    setWalk(String(DEFAULT_SETTINGS.speedsKmh.walk));
    setBicycle(String(DEFAULT_SETTINGS.speedsKmh.bicycle));
    setCar(String(DEFAULT_SETTINGS.speedsKmh.car));
    setDetour(String(DEFAULT_SETTINGS.detourFactor));
    setBuffer(String(DEFAULT_SETTINGS.prepBufferMin));
    setError(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const walkVal = Number(walk);
    const bicycleVal = Number(bicycle);
    const carVal = Number(car);
    const detourVal = Number(detour);
    const bufferVal = Number(buffer);

    if (!Number.isFinite(walkVal) || walkVal < 0.5 || walkVal > 20) {
      setError('徒歩の速度は 0.5〜20 km/h の範囲で入力してください。');
      return;
    }
    if (!Number.isFinite(bicycleVal) || bicycleVal < 1 || bicycleVal > 50) {
      setError('自転車の速度は 1〜50 km/h の範囲で入力してください。');
      return;
    }
    if (!Number.isFinite(carVal) || carVal < 5 || carVal > 120) {
      setError('車の速度は 5〜120 km/h の範囲で入力してください。');
      return;
    }
    if (!Number.isFinite(detourVal) || detourVal < 1.0 || detourVal > 5.0) {
      setError('道路の迂回係数は 1.0〜5.0 の範囲で入力してください。');
      return;
    }
    if (!Number.isFinite(bufferVal) || bufferVal < 0 || bufferVal > 120) {
      setError('移動ごとの準備バッファは 0〜120 分の範囲で入力してください。');
      return;
    }

    onSaveSettings({
      speedsKmh: { walk: walkVal, bicycle: bicycleVal, car: carVal },
      detourFactor: Math.round(detourVal * 100) / 100,
      prepBufferMin: Math.round(bufferVal),
    });
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form className="modal-panel" onSubmit={handleSubmit} noValidate>
        <div className="modal-head">
          <h2 id="settings-modal-title" className="modal-title">
            <IconSettings size={18} />
            <span>移動時間計算の設定</span>
          </h2>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={onClose}
            aria-label="閉じる"
          >
            <IconClose size={18} />
          </button>
        </div>

        <div className="modal-body">
          <p className="form-hint" style={{ margin: 0 }}>
            2点間の直線距離に「道路の迂回係数」を掛け、移動手段ごとの平均速度で割って目安移動時間を算出します。
            変更後は「ルートを自動作成」を再実行すると結果に反映されます。
          </p>

          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="setting-walk" className="form-label">
                徒歩（km/h）
              </label>
              <input
                id="setting-walk"
                className="input tabular"
                type="number"
                step="0.5"
                min="0.5"
                max="20"
                value={walk}
                onChange={(e) => setWalk(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="setting-bicycle" className="form-label">
                自転車（km/h）
              </label>
              <input
                id="setting-bicycle"
                className="input tabular"
                type="number"
                step="0.5"
                min="1"
                max="50"
                value={bicycle}
                onChange={(e) => setBicycle(e.target.value)}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="form-field">
              <label htmlFor="setting-car" className="form-label">
                車（km/h）
              </label>
              <input
                id="setting-car"
                className="input tabular"
                type="number"
                step="1"
                min="5"
                max="120"
                value={car}
                onChange={(e) => setCar(e.target.value)}
              />
            </div>

            <div className="form-field">
              <label htmlFor="setting-detour" className="form-label">
                道路の迂回係数（倍）
              </label>
              <input
                id="setting-detour"
                className="input tabular"
                type="number"
                step="0.1"
                min="1.0"
                max="5.0"
                value={detour}
                onChange={(e) => setDetour(e.target.value)}
              />
            </div>
          </div>

          <div className="form-field">
            <label htmlFor="setting-buffer" className="form-label">
              移動ごとの準備バッファ（分）
            </label>
            <input
              id="setting-buffer"
              className="input tabular"
              type="number"
              step="1"
              min="0"
              max="120"
              value={buffer}
              onChange={(e) => setBuffer(e.target.value)}
            />
            <span className="form-hint">
              駐輪・駐車や信号待ちの余裕を加えたい場合に設定してください（初期値：0分）。
            </span>
          </div>

          {error && (
            <div className="form-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <div className="modal-foot" style={{ justifyContent: 'space-between' }}>
          <button type="button" className="btn btn-secondary" onClick={handleReset}>
            初期値に戻す
          </button>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button type="button" className="btn btn-secondary" onClick={onClose}>
              キャンセル
            </button>
            <button id="btn-save-settings" type="submit" className="btn btn-primary">
              <IconCheck size={16} />
              <span>設定を保存</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
