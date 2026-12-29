import { formatDateTime } from '@ims/shared'
import type { ShopPackageData } from '@ims/shared/licence'
import { useMutation } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert } from 'react-native'
import { messageOf } from '../../errors'
import { useT } from '../../i18n'
import { Button, Card, ErrorBox, Field, Muted, Notice, Row, Screen, Title } from '../../ui'
import { useLicence } from './licenceContext'
import { useShopSession } from './sessionContext'
import { EXPORT_PERMISSION, exportPackage, IMPORT_PERMISSION, importPackage, openPackage, packagePasswordProblem, packageSummary, pickPackageFile, type PickedPackage } from './shopPackage'

/** More → Export or import package (design 10 §4.7a). Each card shows only with its permission. */
export function ShopPackageScreen() {
  const t = useT()
  const session = useShopSession()
  const licence = useLicence()
  const mayExport = session.can({ permission: EXPORT_PERMISSION })
  const mayImport = session.can({ permission: IMPORT_PERMISSION })

  return (
    <Screen>
      {!mayExport && !mayImport ? <Notice message={t('You may not do this. Ask the shop owner.')} /> : null}
      {mayExport ? <ExportPackageCard /> : null}
      {mayImport ? <ImportPackageCard allowed={!licence.state.stopped} onImported={session.reload} /> : null}
    </Screen>
  )
}

function ExportPackageCard() {
  const t = useT()
  const session = useShopSession()
  const [password, setPassword] = useState('')
  const [again, setAgain] = useState('')
  const made = useMutation({
    mutationFn: () => exportPackage(session.context!, password),
    onSuccess: () => {
      setPassword('')
      setAgain('')
    },
  })
  const problem = packagePasswordProblem(password)

  return (
    <Card>
      <Title>{t('Export package')}</Title>
      <Muted>{t('Makes one compressed file (.zip) with the whole shop: users, roles, products, categories, pictures, stock, customers, bills and payments. Import it on this phone or a new phone to get everything back.')}</Muted>
      <Field label={t('Package password')} value={password} onChangeText={setPassword} secureTextEntry hint={t('At least 8 characters. Write it down: the package cannot be opened without it.')} />
      <Field label={t('Package password again')} value={again} onChangeText={setAgain} secureTextEntry />
      <ErrorBox message={made.error ? t(messageOf(made.error)) : null} />
      {made.data ? (
        <Notice
          tone="success"
          message={made.data.shared ? t('Package made: {file} ({size} KB)', { file: made.data.fileName, size: made.data.sizeKb }) : t('Package made, but this phone cannot share files.')}
        />
      ) : null}
      <Button label={t('Export package and share it')} busy={made.isPending} disabled={!!problem || password !== again || !session.context} onPress={() => made.mutate()} />
    </Card>
  )
}

/**
 * Import package: replaces everything on this phone with a package. In the shop (More) and on a new phone's set-up
 * screen. Needs an active licence.
 */
export function ImportPackageCard({ allowed, onImported }: { allowed: boolean; onImported: () => Promise<void> }) {
  const t = useT()
  const session = useShopSession()
  const [picked, setPicked] = useState<PickedPackage | null>(null)
  const [password, setPassword] = useState('')
  const [opened, setOpened] = useState<ShopPackageData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const summary = opened ? packageSummary(opened) : null
  const otherShop = !!summary && !!session.business && summary.shopCode !== session.business.code

  const run = async (work: () => Promise<void>) => {
    setBusy(true)
    setError(null)
    try {
      await work()
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }

  const choose = () =>
    run(async () => {
      setOpened(null)
      setPassword('')
      setPicked(await pickPackageFile())
    })

  const open = () => run(async () => setOpened(await openPackage(picked!, password)))

  const confirmImport = () =>
    Alert.alert(
      t('Replace everything on this phone?'),
      `${otherShop ? `${t('This package is from another shop: {name}.', { name: summary!.shopName })} ` : ''}${t('All products, bills, customers and users on this phone are replaced by the package. Everybody signs in again with the passwords of the package.')}`,
      [
        { text: t('Keep'), style: 'cancel' },
        {
          text: t('Import'),
          style: 'destructive',
          onPress: () =>
            void run(async () => {
              await importPackage(session.context, opened!)
              await onImported()
            }),
        },
      ],
    )

  return (
    <Card>
      <Title>{t('Import package')}</Title>
      {!allowed ? (
        <Muted>{t('The licence is stopped. Connect to the internet first: an import needs an active licence.')}</Muted>
      ) : (
        <>
          <Muted>{t('Brings a whole shop from a package file onto this phone. Everything on this phone now is replaced.')}</Muted>
          <Button label={picked ? t('Choose another file') : t('Choose the package file')} variant="outline" busy={busy && !picked} onPress={() => void choose()} />
          {picked ? (
            <>
              <Row label={t('File')} value={picked.name} />
              <Row label={t('Shop')} value={picked.manifest.shopName} />
              <Row label={t('Made on')} value={formatDateTime(picked.manifest.createdAt)} />
            </>
          ) : null}
          {picked && !summary ? (
            <>
              <Field label={t('Package password')} value={password} onChangeText={setPassword} secureTextEntry />
              <Button label={t('Open the package')} busy={busy} disabled={!password} onPress={() => void open()} />
            </>
          ) : null}
          {summary ? (
            <>
              <Row label={t('Users')} value={String(summary.users)} />
              <Row label={t('Products')} value={String(summary.products)} />
              <Row label={t('Categories')} value={String(summary.categories)} />
              <Row label={t('Customers')} value={String(summary.customers)} />
              <Row label={t('Bills')} value={String(summary.bills)} />
              <Row label={t('Pictures')} value={String(summary.pictures)} />
              {otherShop ? <Notice message={t('This package is from another shop: {name}.', { name: summary.shopName })} /> : null}
              <Button label={t('Import this package')} variant="danger" busy={busy} onPress={confirmImport} />
            </>
          ) : null}
          <ErrorBox message={error ? t(error) : null} />
        </>
      )}
    </Card>
  )
}
