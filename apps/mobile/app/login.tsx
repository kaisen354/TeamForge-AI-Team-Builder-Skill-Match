import { Feather } from '@expo/vector-icons';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Toggle } from '@/components/ui';
import { isMockAuth, useAuth } from '@/lib/auth';
import { biometricsAvailable } from '@/lib/biometrics';
import { describeAuthError, isDemoEmail } from '@/lib/email-login';
import { font, radius, space, useTheme } from '@/lib/theme';

/** Supabase refuses a new code for the same email within 60 seconds */
const RESEND_AFTER = 60;

export default function Login() {
  const { colors } = useTheme();
  const { sendCode, verifyCode, signInWithPassword, linkError } = useAuth();
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [step, setStep] = useState<'email' | 'code' | 'password'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canBio, setCanBio] = useState(false);
  const [useBio, setUseBio] = useState(true);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    biometricsAvailable().then(setCanBio);
  }, []);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const input = {
    height: 48, borderWidth: 1, borderColor: colors.borderStrong, borderRadius: radius.md,
    paddingHorizontal: 14, fontSize: 15, color: colors.text, backgroundColor: colors.surface,
  } as const;

  async function onSend() {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    setBusy(true);
    try {
      await sendCode(email.trim(), canBio && useBio);
      setCode('');
      setStep('code');
      setResendIn(RESEND_AFTER);
    } catch (e) {
      setError(describeAuthError(e, 'send'));
    } finally {
      setBusy(false);
    }
  }

  async function onVerify() {
    setError(null);
    if (code.trim().length < 6) return setError('Enter the code from your email.');
    setBusy(true);
    try {
      await verifyCode(email.trim(), code.trim(), canBio && useBio);
    } catch (e) {
      setError(describeAuthError(e, 'verify'));
    } finally {
      setBusy(false);
    }
  }

  async function onPasswordSignIn() {
    setError(null);
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) return setError('Enter a valid email address.');
    if (!password) return setError('Enter your password.');
    setBusy(true);
    try {
      await signInWithPassword(email.trim(), password, canBio && useBio);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : 'Could not sign in. Check the email and password.');
    } finally {
      setBusy(false);
    }
  }

  const goTo = (next: 'email' | 'password') => {
    setError(null);
    setCode('');
    setPassword('');
    setStep(next);
  };

  const shownError = error ?? linkError;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: space.xxl, paddingTop: 48, gap: 28, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
          <View style={{ gap: space.lg }}>
            <View style={{ width: 52, height: 52, borderRadius: radius.lg, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#FFFFFF', fontSize: 20, fontWeight: '700' }}>TF</Text>
            </View>
            <View style={{ gap: space.sm }}>
              <Text style={[font.title, { color: colors.text, fontSize: 30 }]}>Sign in to TeamForge</Text>
              <Text style={[font.body, { color: colors.textMuted, lineHeight: 22 }]}>
                Find teammates by skill and availability, and build your hackathon team in one place.
              </Text>
            </View>
          </View>

          <Card style={{ gap: 14 }}>
            {step === 'email' ? (
              <>
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>College email</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="aniket@college.edu"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  accessibilityLabel="College email"
                  style={input}
                  onSubmitEditing={onSend}
                />
                <Button title="Send login code" onPress={onSend} loading={busy} />
                <Button title="Sign in with a password instead" variant="ghost" onPress={() => goTo('password')} />
              </>
            ) : step === 'password' ? (
              <>
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>Email</Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="aarav.sharma@demo.teamforge.app"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoComplete="email"
                  keyboardType="email-address"
                  accessibilityLabel="Email"
                  style={input}
                />
                <Text style={{ fontSize: 13, fontWeight: '500', color: colors.text }}>Password</Text>
                <TextInput
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Password"
                  placeholderTextColor={colors.textFaint}
                  autoCapitalize="none"
                  autoComplete="current-password"
                  secureTextEntry
                  accessibilityLabel="Password"
                  style={input}
                  onSubmitEditing={onPasswordSignIn}
                />
                <Button title="Sign in" onPress={onPasswordSignIn} loading={busy} />
                <Button title="Email me a login code instead" variant="ghost" onPress={() => goTo('email')} />
              </>
            ) : (
              <>
                {!isMockAuth && isDemoEmail(email) ? (
                  <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
                    <Text style={{ color: colors.text, fontWeight: '600' }}>{email}</Text> is a demo account, so no email was sent.
                    Get its code with scripts/login-code.ts in apps/api, or go back and sign in with its password.
                  </Text>
                ) : (
                  <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
                    We sent a sign-in email to <Text style={{ color: colors.text, fontWeight: '600' }}>{email}</Text>.
                    {isMockAuth
                      ? '  (demo mode: any 6 digits work)'
                      : ' Enter the code from it, or open the email on this phone and tap its link.'}
                  </Text>
                )}
                <TextInput
                  value={code}
                  // Supabase sends 6-10 digits depending on the project's "Email OTP Length" setting
                  onChangeText={(t) => setCode(t.replace(/\D/g, '').slice(0, 10))}
                  placeholder="123456"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="number-pad"
                  autoComplete="one-time-code"
                  accessibilityLabel="Login code"
                  style={[input, { letterSpacing: 6, fontSize: 20, textAlign: 'center' }]}
                  onSubmitEditing={onVerify}
                />
                <Button title="Verify and sign in" onPress={onVerify} loading={busy} />
                <Button
                  title={resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
                  variant="ghost"
                  onPress={onSend}
                  disabled={busy || resendIn > 0}
                />
                <Button title="Use a different email" variant="ghost" onPress={() => goTo('email')} />
              </>
            )}
            {shownError ? <Text accessibilityLiveRegion="polite" style={{ color: colors.danger, fontSize: 13 }}>{shownError}</Text> : null}
          </Card>

          {canBio ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14, backgroundColor: colors.primarySoft, borderRadius: radius.lg, padding: space.lg }}>
              <Feather name="lock" size={22} color={colors.primary} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 14, fontWeight: '600', color: colors.primarySoftText }}>Unlock with fingerprint</Text>
                <Text style={{ fontSize: 12, color: colors.primarySoftText }}>Skip the code next time</Text>
              </View>
              <Toggle value={useBio} onChange={setUseBio} label="Unlock with fingerprint" />
            </View>
          ) : null}

          <Text style={{ marginTop: 'auto', fontSize: 12, color: colors.textFaint, textAlign: 'center' }}>
            By continuing you agree to the Terms and Privacy policy
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
