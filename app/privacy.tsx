import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { color, layout, space, type } from '../theme/tokens';
import { BackLink } from '../components/shell/BackLink';
import { SUPPORT_EMAIL, contactSupport } from '../lib/support';

/**
 * Privacy policy. App Store Connect will not accept an app record without a **publicly reachable**
 * privacy policy URL, so this screen is deliberately a route rather than a bundled string: the web
 * export (`expo export -p web`) emits it as `/privacy`, which is the URL pasted into App Store
 * Connect and into the "Privacy Policy" field of the Apple privacy questionnaire.
 *
 * It must stay truthful against the schema, because the App Privacy labels are checked against
 * behaviour, not against this prose. What the app actually collects today:
 *   · email — Supabase auth (email OTP). Identity only; never shown to other users.
 *   · handle, posts, captions, photos — the content you publish, public unless the post is private.
 *   · coarse coordinates + a neighbourhood label, captured only when you add a location to a post
 *     or ask for the `nearby` feed (lib/location.ts — opt-in, permission-gated).
 *   · an anonymous visitor uuid for the funnel counts (lib/analytics.ts — random, derived from
 *     nothing about the person, two event kinds only).
 * There is no advertising SDK, no third-party analytics, and no tracking across other apps —
 * which is what lets the questionnaire answer "no" to Tracking. If any of that changes, this
 * screen and the App Privacy answers in TESTFLIGHT.md change in the same commit.
 */
const COLLECTED: [string, string][] = [
  ['your email', 'so you can sign in. we never show it to anyone else.'],
  ['your handle, quests, captions and photos', 'this is the bit you publish. public posts are visible to anyone; private ones only to you.'],
  [
    'roughly where a quest happened',
    'only when you add a location to a post, or ask for quests near you. you can say no and the app still works.',
  ],
  ['an anonymous id', 'a random number on your device so we can count how many people showed up. once you sign in it’s linked to your account, so we can count who signed up; deleting your account removes that link. it isn’t tied to your phone or any ad network.'],
];

export default function PrivacyScreen() {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={styles.page}
      contentContainerStyle={[
        styles.content,
        { paddingTop: insets.top + space.sm, paddingBottom: insets.bottom + space.huge },
      ]}
    >
      <BackLink />
      <Text style={styles.title}>privacy</Text>

      <Text style={styles.lead}>
        getgo is a diary of sidequests people actually went on. we collect the little we need to run
        it, we don’t sell it, and we don’t track you across other apps. no ad networks, no
        third-party analytics.
      </Text>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>WHAT WE COLLECT</Text>
        {COLLECTED.map(([what, why]) => (
          <View key={what} style={styles.row}>
            <Text style={styles.item}>— {what}</Text>
            <Text style={styles.sub}>{why}</Text>
          </View>
        ))}
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>WHERE IT LIVES</Text>
        <Text style={styles.body}>
          on supabase (postgres + file storage), who host it for us and process it on our
          instructions. nobody else gets it. we don’t sell or rent your data, ever.
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>YOUR PHOTOS</Text>
        <Text style={styles.body}>
          a post needs a photo, and photos you post are published with the post. we only read the
          photo you choose — the app never browses your library in the background.
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>KEPT POST ATTEMPTS</Text>
        <Text style={styles.body}>
          before sending a post, we keep its text, chosen location and uploaded photo paths on
          this device so you can check or finish it after reopening the app. no extra photo copy
          is kept in that reminder. it’s shown only when you’re signed into the same account.
          checking a successful post clears the reminder; you can also forget it in the post
          screen. signing out alone doesn’t clear it. clearing this app’s data clears it too.
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>DELETING YOUR ACCOUNT</Text>
        <Text style={styles.body}>
          settings → <Text style={styles.emph}>delete account</Text>, in the app, no email required.
          that signs you out for good and frees your handle. the quests you already posted stay in
          the archive — other people’s rarity counts and “you’re the 4th ever” stamps are built on
          them, and rewriting someone else’s history isn’t ours to do. they’re no longer attached to
          an account you can sign into. to remove one post from the feed and your log, open it
          and choose “remove this post”. its completion record stays so other people’s stamps
          don’t change. photo links already shared may still work; contact us below if you need
          the photo itself removed.
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>AGE</Text>
        <Text style={styles.body}>
          getgo is for people 13 and over. if you’re younger, don’t sign up.
        </Text>
      </View>

      <View style={styles.section}>
        <Text style={styles.sectionLabel}>ASK US ANYTHING</Text>
        <Text style={styles.body}>
          want a copy of your data, a correction, or everything wiped? email us and we’ll sort it.
        </Text>
        <Pressable onPress={() => contactSupport()} hitSlop={8} accessibilityRole="button">
          <Text style={styles.contact}>{SUPPORT_EMAIL}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: color.ground },
  content: {
    paddingHorizontal: layout.pageMargin,
    gap: space.xl,
    // Same reading measure cap as the guidelines screen — this one is also read on the web.
    maxWidth: 680,
  },
  title: { ...type.detailTitle, color: color.ink, marginTop: space.md },
  lead: { ...type.body, color: color.ink },
  section: { gap: space.sm },
  sectionLabel: { ...type.microLabel, color: color.inkMuted },
  row: { gap: space.xs },
  item: { ...type.body, color: color.ink },
  sub: { ...type.secondary, color: color.inkMuted },
  body: { ...type.body, color: color.ink },
  emph: { color: color.ink, textDecorationLine: 'underline' },
  contact: { ...type.dataLine, color: color.ink, textDecorationLine: 'underline' },
});
