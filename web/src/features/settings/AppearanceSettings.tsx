import { useState } from 'react';
import type { FormEvent } from 'react';
import { RequestNotice } from '../../shared/ui/RequestNotice';

const backgrounds = { default: 'Mặc định', white: 'Trắng', mist: 'Xanh nhạt', cream: 'Kem' } as const;
const fonts = { system: 'Phông hệ thống', arial: 'Arial', verdana: 'Verdana' } as const;
const sizes = { small: 'Nhỏ', default: 'Chuẩn', large: 'Lớn' } as const;

export interface AppearancePreferences {
  background: keyof typeof backgrounds;
  font: keyof typeof fonts;
  size: keyof typeof sizes;
}

const defaultAppearance: AppearancePreferences = { background: 'default', font: 'system', size: 'default' };

function isOption<T extends Record<string, string>>(choices: T, value: unknown): value is keyof T {
  return typeof value === 'string' && Object.hasOwn(choices, value);
}

export function readAppearancePreference(key: string | null): AppearancePreferences {
  try {
    const raw = key ? localStorage.getItem(key) : null;
    if (!raw) return defaultAppearance;
    const preference: Partial<AppearancePreferences> | null = JSON.parse(raw);
    if (!preference) return defaultAppearance;
    return {
      background: isOption(backgrounds, preference.background) ? preference.background : defaultAppearance.background,
      font: isOption(fonts, preference.font) ? preference.font : defaultAppearance.font,
      size: isOption(sizes, preference.size) ? preference.size : defaultAppearance.size,
    };
  } catch {
    return defaultAppearance;
  }
}

export function AppearanceSettings({ preference, onSave }: {
  preference: AppearancePreferences;
  onSave: (value: AppearancePreferences) => boolean;
}) {
  const [draft, setDraft] = useState(preference);
  const [result, setResult] = useState<'saved' | 'error'>();
  const changed = draft.background !== preference.background || draft.font !== preference.font || draft.size !== preference.size;
  const isDefault = draft.background === defaultAppearance.background && draft.font === defaultAppearance.font && draft.size === defaultAppearance.size;

  function updateDraft(value: AppearancePreferences) {
    setDraft(value);
    setResult(undefined);
  }

  function handleSave(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) setResult(onSave(draft) ? 'saved' : 'error');
  }

  return (
    <form className="profile-card settings-section appearance-form" onSubmit={handleSave}>
      <fieldset className="appearance-colors">
        <legend>Màu nền</legend>
        <div className="appearance-swatches">
          {Object.keys(backgrounds).filter((value) => isOption(backgrounds, value)).map((value) => (
            <label key={value}>
              <input
                className="visually-hidden"
                type="radio"
                name="appearance-background"
                value={value}
                checked={draft.background === value}
                onChange={() => updateDraft({ ...draft, background: value })}
              />
              <span className="appearance-swatch" data-appearance-background={value} aria-hidden="true" />
              {backgrounds[value]}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="appearance-fields">
        <label className="form-field">
          <span>Phông chữ</span>
          <select className="form-input" value={draft.font} onChange={(event) => {
            const value = event.currentTarget.value;
            if (isOption(fonts, value)) updateDraft({ ...draft, font: value });
          }}>
            {Object.entries(fonts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="form-field">
          <span>Cỡ chữ</span>
          <select className="form-input" value={draft.size} onChange={(event) => {
            const value = event.currentTarget.value;
            if (isOption(sizes, value)) updateDraft({ ...draft, size: value });
          }}>
            {Object.entries(sizes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div
        className="appearance-preview"
        data-appearance-background={draft.background}
        data-appearance-font={draft.font}
        data-appearance-size={draft.size}
      >
        <h3>Xem trước</h3>
        <p>Tổng quan tài khoản MiniBank</p>
      </div>
      {result === 'saved' && <RequestNotice tone="success">Đã lưu giao diện.</RequestNotice>}
      {result === 'error' && <RequestNotice tone="error">Không lưu được giao diện trên trình duyệt này.</RequestNotice>}
      <div className="profile-form-actions">
        <button className="secondary-button" type="button" onClick={() => updateDraft(defaultAppearance)} disabled={isDefault}>
          Khôi phục mặc định
        </button>
        <button className="primary-link" type="submit" disabled={!changed}>Lưu giao diện</button>
      </div>
    </form>
  );
}
