import { languages } from '@ims/shared'
import { Chips } from './ui'
import { chooseLanguage, useLanguage, useT } from './i18n'

/** English, Telugu or Hindi, each in its own script so people find theirs. */
export function LanguageChooser({ signedIn }: { signedIn: boolean }) {
  const t = useT()
  const language = useLanguage()
  return (
    <Chips
      label={t('Language')}
      options={languages.map((l) => ({ value: l.code, label: l.name }))}
      value={language}
      onChange={(value) => void chooseLanguage(value, signedIn)}
    />
  )
}
