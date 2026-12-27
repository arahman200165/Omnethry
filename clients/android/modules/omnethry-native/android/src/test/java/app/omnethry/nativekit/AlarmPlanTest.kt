package app.omnethry.nativekit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class AlarmPlanTest {
  private val first = Alarm("one", 1_000)
  private val second = Alarm("two", 2_000)

  @Test
  fun `an alarm is written and read back`() {
    assertEquals(first, Alarm.read(first.written()))
    assertNull(Alarm.read("not an alarm"))
  }

  @Test
  fun `what was said is not said again, unless its time moved`() {
    val said = setOf(first.written())
    assertEquals(listOf(second), AlarmPlan.toSet(listOf(first, second), said))
    val snoozed = first.copy(at = 3_000)
    assertEquals(listOf(snoozed), AlarmPlan.toSet(listOf(snoozed), said))
  }

  @Test
  fun `what can no longer be asked for is forgotten`() {
    val said = setOf(first.written(), second.written())
    assertEquals(setOf(second.written()), AlarmPlan.stillSaid(said, listOf(second)))
  }

  @Test
  fun `a notification is taken down once its reminder no longer waits`() {
    val shown = listOf("one", "two", "three")
    val down = AlarmPlan.toTakeDown(shown, setOf("two"), listOf(first), setOf(first.written()))
    // One went off early by this phone's clock and two is due, so only three goes.
    assertEquals(listOf("three"), down)
  }
}
