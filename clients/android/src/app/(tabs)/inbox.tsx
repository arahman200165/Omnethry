import { shielded } from '../../device/shielded';
import { InboxScreen } from '../../records/inbox-screen';

export default shielded(function Inbox() {
  return <InboxScreen />;
});
