import React, {createContext, useContext, useEffect, useRef, useState} from 'react';
import {Alert, Pressable as NativePressable, Text as NativeText, TextInput as NativeTextInput,
  type PressableProps, type TextProps, type TextInputProps} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import {localeFor, translate, type AppLanguage} from '../core/language';
import {createLanguagePreference} from '../core/languagePreference';

const preference = createLanguagePreference(FileSystem, `${FileSystem.documentDirectory}language.json`);
type LanguageContextValue = {
  language: AppLanguage; locale: string; ready: boolean; saving: boolean;
  changeLanguage(language: AppLanguage): Promise<void>;
  t(text: string): string;
  alert: typeof Alert.alert;
};
const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({children}: {children: React.ReactNode}) {
  const [language, setLanguage] = useState<AppLanguage>('en');
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const changing = useRef(false);
  const currentLanguage = useRef(language);
  currentLanguage.current = language;
  useEffect(() => {
    let mounted = true;
    void preference.load().then((value) => { if (mounted) setLanguage(value); })
      .catch((error) => console.warn('Could not read language preference:', String(error)))
      .finally(() => { if (mounted) setReady(true); });
    return () => { mounted = false; };
  }, []);
  // An async operation may finish after the user changes the UI language.
  const t = (text: string) => translate(text, currentLanguage.current);
  const alert: typeof Alert.alert = (title, message, buttons, options) => Alert.alert(
    t(title), message ? t(message) : message,
    buttons?.map((button) => ({...button, text: button.text ? t(button.text) : button.text})), options,
  );
  const changeLanguage = async (next: AppLanguage) => {
    if (!ready || changing.current || next === language) return;
    changing.current = true; setSaving(true);
    try { await preference.save(next); setLanguage(next); }
    catch (error) { alert('Could not save language', String(error)); }
    finally { changing.current = false; setSaving(false); }
  };
  return <LanguageContext.Provider value={{language, locale: localeFor(language), ready, saving, changeLanguage, t, alert}}>
    {children}
  </LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error('LanguageProvider is required');
  return context;
}

export function Text({children, translateText = true, ...props}: TextProps & {translateText?: boolean}) {
  const {t} = useLanguage();
  const parts = React.Children.toArray(children);
  const plain = parts.every((part) => typeof part === 'string' || typeof part === 'number');
  return <NativeText {...props}>{translateText && plain ? t(parts.join('')) : children}</NativeText>;
}

export function TextInput(props: TextInputProps) {
  const {t} = useLanguage();
  return <NativeTextInput {...props} placeholder={props.placeholder ? t(props.placeholder) : undefined}
    accessibilityLabel={props.accessibilityLabel ? t(props.accessibilityLabel) : undefined} />;
}

export function Pressable(props: PressableProps) {
  const {t} = useLanguage();
  return <NativePressable {...props} accessibilityLabel={props.accessibilityLabel ? t(props.accessibilityLabel) : undefined}
    accessibilityHint={props.accessibilityHint ? t(props.accessibilityHint) : undefined} />;
}
