import { Redirect, useLocalSearchParams } from 'expo-router';

/**
 * Legacy /activity compatibility (1.0.5): the standalone Activity tab was
 * merged into the Usage page as its top block. Old links (and any preserved
 * ?type= service) land on that block via ?section=activity.
 */
export default function LegacyActivityRoute() {
  const { type } = useLocalSearchParams<{ type?: string }>();
  const svc = type === 'commandcode' || type === 'opencode_go' ? type : null;
  const href = svc ? `/usage?type=${svc}&section=activity` : '/usage?section=activity';
  return <Redirect href={href as any} />;
}
