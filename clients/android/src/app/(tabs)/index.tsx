import { shielded } from '../../device/shielded';
import { TodayScreen } from '../../today/today-screen';

export default shielded(function Today() {
  return <TodayScreen />;
});
