import { useEffect, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native'
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context'
import { WebView } from 'react-native-webview'
import {
  canOfferCheckout,
  inPortal,
  login,
  logout,
  portalUrl,
  schoolCode,
  type Route,
  type Trip,
} from './protocol'
import { authorize, start, status, stop, transport } from './trip'

type Account = Awaited<ReturnType<typeof login>>
type Live = NonNullable<Awaited<ReturnType<typeof status>>>

function Button({
  label,
  onPress,
  muted = false,
  disabled = false,
  danger = false,
}: {
  label: string
  onPress: () => void
  muted?: boolean
  disabled?: boolean
  danger?: boolean
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        muted && s.muted,
        danger && s.danger,
        (pressed || disabled) && s.dim,
      ]}
      onPress={onPress}
    >
      <Text style={[s.buttonText, muted && s.mutedText]}>{label}</Text>
    </Pressable>
  )
}

function Portal({ school }: { school: string }) {
  const browser = useRef<WebView>(null)
  const loadedPage = useRef('')
  const [failed, setFailed] = useState(false)
  const [back, setBack] = useState(false)
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    if (!back) return
    const handler = BackHandler.addEventListener('hardwareBackPress', () => {
      browser.current?.goBack()
      return true
    })
    return () => handler.remove()
  }, [back])
  function block() {
    Alert.alert(
      'Link outside the school portal',
      'Open the school portal in your regular browser to use external links.',
    )
  }
  function offerCheckout(url: string) {
    Alert.alert(
      'Open Stripe Checkout?',
      'Complete payment and any bank verification in your browser. Return to Classwell, open Online payments and choose Check status if the payment is pending.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Open browser',
          onPress: () => {
            void Linking.openURL(url).catch(() =>
              Alert.alert(
                'Could not open the browser',
                'Go to Online payments and choose Resume to try again.',
              ),
            )
          },
        },
      ],
    )
  }
  if (failed)
    return (
      <View style={s.panel}>
        <Text style={s.heading}>Portal unavailable</Text>
        <Text style={s.copy}>Check your connection and try again.</Text>
        <Button label="Reload portal" onPress={() => setFailed(false)} />
      </View>
    )
  return (
    <View style={s.fill}>
      <View style={s.toolbar}>
        <Button muted disabled={!back} label="Back" onPress={() => browser.current?.goBack()} />
        {loading ? (
          <ActivityIndicator color="#14634c" />
        ) : (
          <Text numberOfLines={1} style={s.status}>
            {school || 'School portal'}
          </Text>
        )}
        <Button muted label="Reload" onPress={() => browser.current?.reload()} />
      </View>
      <WebView
        ref={browser}
        source={{ uri: portalUrl(school) }}
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={({ url, isTopFrame }) => {
          if (inPortal(url)) return true
          if (canOfferCheckout(loadedPage.current, url, isTopFrame)) offerCheckout(url)
          else block()
          return false
        }}
        onOpenWindow={block}
        onNavigationStateChange={(state) => setBack(state.canGoBack)}
        onError={() => setFailed(true)}
        onLoadStart={() => setLoading(true)}
        onLoadEnd={({ nativeEvent }) => {
          loadedPage.current = nativeEvent.url
          setLoading(false)
        }}
        allowsBackForwardNavigationGestures
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        geolocationEnabled={false}
        javaScriptCanOpenWindowsAutomatically={false}
        mixedContentMode="never"
        allowFileAccess={false}
        allowFileAccessFromFileURLs={false}
        allowUniversalAccessFromFileURLs={false}
      />
    </View>
  )
}

const warning = 'Use these controls only when safely parked. Start only from an authorized device on the bus.'
const offlineStop =
  'Sharing interrupted. Check location settings. The last server reading expires within 75 seconds.'
function Shell() {
  const [screen, show] = useState<'portal' | 'bus'>('portal')
  const [school, choose] = useState('')
  const [changeSchool, change] = useState(false)
  const [input, setInput] = useState('')
  const [ready, setReady] = useState(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [account, setAccount] = useState<Account>()
  const [route, select] = useState<Route>()
  const [leg, direction] = useState<Trip['leg']>('pickup')
  const [live, setLive] = useState<Live>()
  const [busy, setBusy] = useState('')
  const [message, tell] = useState('')

  function signOut() {
    setAccount(undefined)
    select(undefined)
    setPassword('')
    setCode('')
    if (account) void logout(transport, account.session).catch(() => {})
  }

  useEffect(() => {
    let mounted = true
    async function restore() {
      try {
        const active = await status()
        if (!mounted) return
        if (active) {
          show('bus')
          setLive(active)
        } else if (live) {
          setLive(undefined)
          tell('Trip ended or interrupted. Sign in to start again.')
        }
      } catch {
        await stop().catch(() => {})
        if (mounted) {
          show('bus')
          setLive(undefined)
          tell(offlineStop)
        }
      } finally {
        if (mounted) setReady(true)
      }
    }
    if (!ready) void restore()
    if (!live || busy)
      return () => {
        mounted = false
      }
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') void restore()
    }, 5000)
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void restore()
    })
    return () => {
      mounted = false
      clearInterval(timer)
      sub.remove()
    }
  }, [ready, !!live, busy])

  // Route selection is a short, memory-only sign-in. No background task or
  // durable native session exists until the separate share confirmation.
  useEffect(() => {
    if (!account || busy) return
    const timer = setTimeout(
      () => {
        signOut()
        tell('Sign in again to choose a route.')
      },
      5 * 60 * 1000,
    )
    return () => clearTimeout(timer)
  }, [account, busy])

  async function signIn() {
    setBusy('Checking assigned routes…')
    tell('')
    setPassword('')
    setCode('')
    try {
      const current = await login(transport, { school, email, password, code })
      setAccount(current)
      select(current.routes[0])
    } catch (error) {
      tell((error as Error).message)
    } finally {
      setBusy('')
    }
  }

  async function begin(account: Account, route: Route) {
    let started = false
    setBusy('Checking location access…')
    tell('')
    try {
      await authorize()
      setBusy('Getting a fresh GPS reading…')
      await start(account.session, route, leg)
      started = true
      setAccount(undefined)
      select(undefined)
      const active = await status()
      if (!active) throw new Error('Trip failed to start.')
      setLive(active)
    } catch (error) {
      if (started) await stop().catch(() => {})
      signOut()
      tell((error as Error).message || offlineStop)
    } finally {
      setBusy('')
    }
  }

  function confirm() {
    if (!route || !account) return
    Alert.alert(
      'Share precise bus location?',
      route.name +
        ' · ' +
        route.vehicle +
        ' · ' +
        (leg === 'pickup' ? 'Pickup' : 'Drop-off') +
        '\n\nAdministrators, the assigned transporter and linked families can see this device’s live location. If the school enables traffic estimates, Google Maps receives bus and stop coordinates. Updates continue when you switch apps or lock the screen. Stop in Bus GPS at any time. Trips end within two hours.\n\n' +
        (Platform.OS === 'android'
          ? 'Choose Allow all the time in Settings to enable background updates.'
          : 'Choose Always when asked for background location access.'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start sharing', onPress: () => void begin(account, route) },
      ],
    )
  }

  async function finish() {
    setBusy('Stopping location sharing…')
    try {
      await stop()
      tell('Trip ended. Location sharing is off.')
    } catch {
      tell(offlineStop)
    } finally {
      setLive(undefined)
      setBusy('')
    }
  }

  function switchScreen() {
    signOut()
    setEmail('')
    tell('')
    change(false)
    show(screen === 'bus' ? 'portal' : 'bus')
  }

  if (!ready) return <ActivityIndicator style={s.fill} color="#14634c" />
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.fill}>
      <View style={s.header}>
        <Text style={s.brand}>Classwell</Text>
        {!live && !busy && (
          <Button muted label={screen === 'portal' ? 'Bus GPS' : 'School portal'} onPress={switchScreen} />
        )}
      </View>
      {screen === 'portal' && !changeSchool ? (
        <View style={s.fill}>
          <Portal school={school} />
          <Button
            muted
            label="Switch school"
            onPress={() => {
              setInput(school)
              change(true)
            }}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.stack} keyboardShouldPersistTaps="handled">
          {changeSchool ? (
            <View style={s.panel}>
              <Text style={s.heading}>School code</Text>
              <Text style={s.copy}>
                Use the code in the school link. Leave blank for the main school. Sign out before switching on
                a shared device.
              </Text>
              <TextInput
                style={s.field}
                value={input}
                onChangeText={setInput}
                autoCapitalize="none"
                autoCorrect={false}
                accessibilityLabel="School code"
                placeholder="School code"
              />
              <Button
                label="Open school"
                onPress={() => {
                  try {
                    choose(schoolCode(input))
                    change(false)
                    tell('')
                  } catch {
                    tell('Check the school code.')
                  }
                }}
              />
              <Button
                label="Cancel"
                muted
                onPress={() => {
                  change(false)
                  tell('')
                }}
              />
            </View>
          ) : (
            <>
              <View style={s.panel}>
                <Text style={s.kicker}>{live ? 'LOCATION SHARING ON' : 'TRANSPORTERS'}</Text>
                <Text style={s.heading}>{live ? live.route.name : 'Bus GPS'}</Text>
                {live ? (
                  <>
                    <Text style={s.copy}>
                      {live.route.vehicle} · {live.leg === 'pickup' ? 'Pickup' : 'Drop-off'}
                    </Text>
                    <Text style={s.copy}>Last reading · {new Date(live.last).toLocaleTimeString()}</Text>
                    <Text style={s.copy}>
                      Sharing ends by {new Date(live.endAt).toLocaleTimeString()}. The school stops displaying
                      the location after 75 seconds without a fresh reading.
                    </Text>
                    <Button danger disabled={!!busy} label="Stop sharing" onPress={() => void finish()} />
                  </>
                ) : account ? (
                  <>
                    <Text style={s.copy}>Choose your assigned route and direction. {warning}</Text>
                    {account.routes.map((bus) => (
                      <Button
                        key={bus.id}
                        label={bus.name + ' · ' + bus.vehicle}
                        muted={route?.id !== bus.id}
                        disabled={!!busy}
                        onPress={() => select(bus)}
                      />
                    ))}
                    <View style={s.row}>
                      <Button
                        disabled={!!busy}
                        muted={leg !== 'pickup'}
                        label="Pickup"
                        onPress={() => direction('pickup')}
                      />
                      <Button
                        disabled={!!busy}
                        muted={leg !== 'dropoff'}
                        label="Drop-off"
                        onPress={() => direction('dropoff')}
                      />
                    </View>
                    <Text style={s.copy}>
                      Share this device’s precise location with school staff and families on this route,
                      including while the screen is locked. You can stop sharing here at any time.
                    </Text>
                    <Button label="Review and start trip" onPress={confirm} disabled={!!busy} />
                    <Button muted label="Sign out" onPress={signOut} disabled={!!busy} />
                  </>
                ) : (
                  <>
                    <Text style={s.copy}>
                      Sign in with your transporter account. The school portal has a separate session.
                      Location sharing starts only after you confirm a trip.
                    </Text>
                    <Button
                      muted
                      label={school ? 'School · ' + school : 'Main school · Change'}
                      disabled={!!busy}
                      onPress={() => {
                        setInput(school)
                        change(true)
                      }}
                    />
                    <TextInput
                      style={s.field}
                      editable={!busy}
                      accessibilityLabel="Transporter email"
                      value={email}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="email-address"
                      autoComplete="email"
                      onChangeText={setEmail}
                      placeholder="Transporter email"
                    />
                    <TextInput
                      style={s.field}
                      editable={!busy}
                      accessibilityLabel="Password"
                      value={password}
                      secureTextEntry
                      autoComplete="current-password"
                      onChangeText={setPassword}
                      placeholder="Password"
                    />
                    <TextInput
                      style={s.field}
                      editable={!busy}
                      accessibilityLabel="Two-step code"
                      value={code}
                      autoCorrect={false}
                      autoCapitalize="none"
                      onChangeText={setCode}
                      placeholder="Two-step code if enabled"
                    />
                    <Button
                      label="View assigned routes"
                      disabled={!!busy || !email.trim() || !password}
                      onPress={() => void signIn()}
                    />
                    <Text style={s.copy}>{warning}</Text>
                  </>
                )}
                {busy && (
                  <Text accessibilityLiveRegion="polite" style={s.status}>
                    {busy}
                  </Text>
                )}
              </View>
            </>
          )}
          {!!message && (
            <Text accessibilityRole="alert" style={s.message}>
              {message}
            </Text>
          )}
        </ScrollView>
      )}
    </KeyboardAvoidingView>
  )
}

export default function App() {
  return (
    <SafeAreaProvider>
      <SafeAreaView style={s.fill}>
        <StatusBar barStyle="dark-content" />
        <Shell />
      </SafeAreaView>
    </SafeAreaProvider>
  )
}
const s = StyleSheet.create({
  fill: { flex: 1, backgroundColor: '#f4f7f6' },
  header: {
    backgroundColor: '#fff',
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  toolbar: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    gap: 8,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  brand: { fontSize: 23, fontWeight: '800', letterSpacing: -0.8, color: '#14563e' },
  stack: { padding: 16, gap: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
  panel: { padding: 20, gap: 14, borderRadius: 20, backgroundColor: '#fff' },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  kicker: { color: '#14634c', fontSize: 12, fontWeight: '700', letterSpacing: 1.6 },
  heading: { fontSize: 26, fontWeight: '700', color: '#18362f' },
  copy: { fontSize: 15, lineHeight: 22, color: '#47615a' },
  button: {
    minHeight: 46,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: '#15634c',
  },
  muted: { backgroundColor: '#e5f3ec' },
  danger: { backgroundColor: '#a73332' },
  dim: { opacity: 0.55 },
  buttonText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  mutedText: { color: '#15503f' },
  field: {
    backgroundColor: '#f8fbf9',
    color: '#18362f',
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    borderWidth: 1,
    borderRadius: 12,
    borderColor: '#c4d8d0',
  },
  status: { color: '#15503f', fontWeight: '600', flexShrink: 1 },
  message: {
    fontSize: 15,
    color: '#67391a',
    padding: 16,
    lineHeight: 21,
    backgroundColor: '#fff0dc',
    borderRadius: 12,
  },
})
