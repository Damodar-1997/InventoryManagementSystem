import type { CreateUnitRequest, ProductDetail, UnitView } from '@ims/shared'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { Alert, View } from 'react-native'
import { fieldErrorsOf, messageOf } from '../errors'
import { useT } from '../i18n'
import { pickPicture, removePicture, uploadPicture, type PictureSource } from '../pictures'
import { ProductPicture } from '../ProductPicture'
import { api } from '../session'
import { radius, sheet, space } from '../theme'
import { showToast } from '../toastStore'
import { Button, Card, ErrorBox, Field, Muted, Segmented, Title } from '../ui'

/** Pieces of the product screens: changing a product's picture, and adding a unit. */

/**
 * A product's picture on Change product details: take a new photo, choose one, or remove it. Each change is saved at
 * once (like the web). Pictures are made small on the phone first (pictures.ts): about 30 to 70 KB each.
 */
export function PictureCard({ product, onChanged }: { product: ProductDetail; onChanged: () => void }) {
  const t = useT()
  const [error, setError] = useState<string | null>(null)
  const change = useMutation({
    mutationFn: async (action: PictureSource | 'remove') => {
      if (action === 'remove') return removePicture(product.id)
      const uri = await pickPicture(action)
      return uri ? uploadPicture(product.id, uri) : null
    },
    onMutate: () => setError(null),
    onSuccess: (result, action) => {
      if (!result) return
      showToast(action === 'remove' ? t('Picture removed.') : t('Picture saved.'))
      onChanged()
    },
    onError: (e) => setError(t(messageOf(e))),
  })
  const busy = change.isPending ? change.variables : null
  return (
    <Card>
      <Title>{t('Picture')}</Title>
      <ProductPicture productId={product.id} imageId={product.imageId ?? null} name={product.name} style={styles.picture} />
      <View style={styles.row}>
        <Button label={t('Take photo')} variant="outline" style={styles.flex} busy={busy === 'camera'} disabled={change.isPending} onPress={() => change.mutate('camera')} />
        <Button label={t('Choose photo')} variant="outline" style={styles.flex} busy={busy === 'library'} disabled={change.isPending} onPress={() => change.mutate('library')} />
      </View>
      {product.imageId ? (
        <Button
          label={t('Remove picture')}
          variant="outline"
          busy={busy === 'remove'}
          disabled={change.isPending}
          onPress={() =>
            Alert.alert(t('Remove the picture?'), t('The product shows its first letters instead.'), [
              { text: t('Cancel'), style: 'cancel' },
              { text: t('Remove'), style: 'destructive', onPress: () => change.mutate('remove') },
            ])
          }
        />
      ) : null}
      <ErrorBox message={error} />
    </Card>
  )
}

/**
 * A new unit (like CTN for cartons, or BAG): its short code, its name, and whether it can be split (1.5 kg) or is
 * counted in whole numbers. Calls onCreated with the new unit; the unit list refreshes.
 */
export function NewUnitCard({ onCreated, onCancel }: { onCreated: (unit: UnitView) => void; onCancel: () => void }) {
  const t = useT()
  const queryClient = useQueryClient()
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [split, setSplit] = useState<'whole' | 'decimals'>('whole')
  const save = useMutation({
    mutationFn: () => api.send<UnitView>('POST', '/api/v1/units', { code: code.trim().toUpperCase(), name: name.trim(), decimalPlaces: split === 'decimals' ? 3 : 0 } satisfies CreateUnitRequest),
    onSuccess: (unit) => {
      void queryClient.invalidateQueries({ queryKey: ['mobile-units'] })
      showToast(t('Unit {code} added.', { code: unit.code }))
      onCreated(unit)
    },
  })
  const errors = fieldErrorsOf(save.error)
  return (
    <Card>
      <Title>{t('New unit')}</Title>
      <Field label={t('Short code')} value={code} onChangeText={(v) => setCode(v.replace(/[^A-Za-z0-9]/g, '').toUpperCase())} error={errors.code} autoCapitalize="characters" autoCorrect={false} maxLength={10} placeholder="CTN" hint={t('1 to 10 letters or numbers. It shows on bills.')} />
      <Field label={t('Name')} value={name} onChangeText={setName} error={errors.name} maxLength={50} placeholder={t('Cartons')} />
      <Segmented
        options={[
          { value: 'whole', label: t('Whole numbers (1, 2, 3)') },
          { value: 'decimals', label: t('Can be split (1.5)') },
        ]}
        value={split}
        onChange={setSplit}
      />
      <Muted>{t('Bags, boxes and pieces are whole numbers. Kilograms and litres can be split.')}</Muted>
      <ErrorBox message={save.error && !errors.code && !errors.name ? t(messageOf(save.error)) : null} />
      <Button label={t('Add unit')} busy={save.isPending} disabled={!code.trim() || !name.trim()} onPress={() => save.mutate()} />
      <Button label={t('Cancel')} variant="outline" onPress={onCancel} />
    </Card>
  )
}

const styles = sheet(() => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', gap: space.sm },
  picture: { width: '100%', height: 220, borderRadius: radius.md },
}))
