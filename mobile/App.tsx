import { createApiClient, type HealthStatus, type SystemInfo } from '@ims/shared'
import { StatusBar } from 'expo-status-bar'
import { useCallback, useEffect, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { apiBaseUrl } from './src/config'

const api = createApiClient({ baseUrl: apiBaseUrl })

type Status =
  | { state: 'checking' }
  | { state: 'online'; info: SystemInfo; database: HealthStatus }
  | { state: 'offline' }

/**
 * Phase 0 mobile shell: proves the app builds and talks to the same API as the web app.
 * Billing, offline storage (SQLite) and sync arrive in Phase 9 (docs/design/05-offline-sync.md).
 */
export default function App() {
  const [status, setStatus] = useState<Status>({ state: 'checking' })

  const check = useCallback(async () => {
    setStatus({ state: 'checking' })
    try {
      const [info, database] = await Promise.all([api.getSystemInfo(), api.getHealth('ready')])
      setStatus({ state: 'online', info, database })
    } catch {
      setStatus({ state: 'offline' })
    }
  }, [])

  useEffect(() => {
    void check()
  }, [check])

  return (
    <View style={styles.screen}>
      <Text style={styles.title}>Inventory</Text>
      <Text style={styles.subtitle}>Mobile app · Phase 0</Text>

      <View style={styles.card}>
        <Text style={styles.cardTitle}>Server connection</Text>
        <Text style={styles.muted}>{apiBaseUrl}</Text>
        {status.state === 'checking' && <ActivityIndicator style={styles.spacer} />}
        {status.state === 'online' && (
          <>
            <Row label="API" value={`Connected · v${status.info.version.split('+')[0]}`} ok />
            <Row
              label="Database"
              value={status.database === 'Unhealthy' ? 'Not ready' : 'Ready'}
              ok={status.database !== 'Unhealthy'}
            />
          </>
        )}
        {status.state === 'offline' && <Row label="API" value="Not reachable" ok={false} />}
        <Pressable accessibilityRole="button" onPress={() => void check()} style={styles.button}>
          <Text style={styles.buttonText}>Check again</Text>
        </Pressable>
      </View>
      <StatusBar style="auto" />
    </View>
  )
}

function Row({ label, value, ok }: { label: string; value: string; ok: boolean }) {
  return (
    <View style={styles.row}>
      <Text style={styles.muted}>{label}</Text>
      <Text style={[styles.badge, ok ? styles.ok : styles.bad]}>{value}</Text>
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#f7f8fa', padding: 24, paddingTop: 72, gap: 4 },
  title: { fontSize: 28, fontWeight: '700', color: '#1f2733' },
  subtitle: { fontSize: 14, color: '#6b7280', marginBottom: 20 },
  card: { backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: '#e5e7eb', padding: 16, gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '600', color: '#1f2733' },
  muted: { fontSize: 13, color: '#6b7280' },
  spacer: { marginVertical: 12 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  badge: { fontSize: 12, fontWeight: '600', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, overflow: 'hidden' },
  ok: { backgroundColor: '#e6f4ec', color: '#1e7a46' },
  bad: { backgroundColor: '#fde8e8', color: '#b42318' },
  button: { marginTop: 8, alignSelf: 'flex-start', borderWidth: 1, borderColor: '#d1d5db', borderRadius: 8, paddingHorizontal: 14, paddingVertical: 8 },
  buttonText: { fontSize: 14, fontWeight: '500', color: '#1f2733' },
})
