import { shielded } from '../../../device/shielded';
import { ActivityScreen } from '../../../records/activity-screen';

export default shielded(function Activity() {
  return <ActivityScreen />;
});
