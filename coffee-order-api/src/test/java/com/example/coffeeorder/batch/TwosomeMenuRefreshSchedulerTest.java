package com.example.coffeeorder.batch;

import com.example.coffeeorder.service.DistributedLockService;
import com.example.coffeeorder.service.TwosomeStoreIntegrationService;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.boot.test.context.ConfigDataApplicationContextInitializer;
import org.springframework.boot.test.context.runner.ApplicationContextRunner;
import org.springframework.scheduling.annotation.EnableScheduling;
import org.springframework.scheduling.config.CronTask;
import org.springframework.scheduling.config.ScheduledTaskHolder;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TwosomeMenuRefreshSchedulerTest {

    @Mock
    private TwosomeStoreIntegrationService integrationService;
    @Mock
    private DistributedLockService lockService;

    @Test
    void refreshesMenusAndPrewarmsConfiguredNumberOfOptions() {
        TwosomeMenuRefreshScheduler scheduler = new TwosomeMenuRefreshScheduler(integrationService, lockService);
        ReflectionTestUtils.setField(scheduler, "prewarmLimit", 10);
        when(lockService.tryAcquireSyncLock()).thenReturn(true);
        when(integrationService.refreshStoreMenus(false)).thenReturn(200);
        when(integrationService.prewarmMenuOptions(10)).thenReturn(8);

        scheduler.refreshStoreMenus();

        verify(integrationService).refreshStoreMenus(false);
        verify(integrationService).prewarmMenuOptions(10);
        verify(lockService).releaseSyncLock();
    }

    @Test
    void skipsRefreshAndPrewarmWhenAnotherJobOwnsTheLock() {
        TwosomeMenuRefreshScheduler scheduler = new TwosomeMenuRefreshScheduler(integrationService, lockService);
        when(lockService.tryAcquireSyncLock()).thenReturn(false);

        scheduler.refreshStoreMenus();

        verify(integrationService, never()).refreshStoreMenus(org.mockito.ArgumentMatchers.anyBoolean());
        verify(integrationService, never()).prewarmMenuOptions(org.mockito.ArgumentMatchers.anyInt());
        verify(lockService, never()).releaseSyncLock();
    }

    @Test
    void refreshesTodaysShareOfOptionsUnlessAnotherJobOwnsTheLock() {
        TwosomeMenuRefreshScheduler scheduler = new TwosomeMenuRefreshScheduler(integrationService, lockService);
        when(lockService.tryAcquireSyncLock()).thenReturn(true, false);

        scheduler.refreshMenuOptions();
        scheduler.refreshMenuOptions();

        verify(integrationService).refreshMenuOptions(LocalDate.now().getDayOfWeek());
        verify(lockService).releaseSyncLock();
    }

    @Test
    void refreshesMenusHourlyDuringStoreHoursAndOptionsOnWeekdayMornings() {
        LocalDate friday = LocalDate.of(2027, 1, 1);
        LocalDate saturday = friday.plusDays(1);
        new ApplicationContextRunner()
                .withInitializer(new ConfigDataApplicationContextInitializer())
                .withPropertyValues("twosome.menu-refresh.enabled=true")
                .withUserConfiguration(Scheduling.class)
                .withBean(TwosomeMenuRefreshScheduler.class,
                        () -> new TwosomeMenuRefreshScheduler(integrationService, lockService))
                .run(context -> {
                    List<CronTask> tasks = context.getBean(ScheduledTaskHolder.class).getScheduledTasks().stream()
                            .map(task -> (CronTask) task.getTask()).toList();
                    CronTask menus = tasks.stream()
                            .filter(task -> task.toString().endsWith(".refreshStoreMenus")).findFirst().orElseThrow();
                    CronTask options = tasks.stream()
                            .filter(task -> task.toString().endsWith(".refreshMenuOptions")).findFirst().orElseThrow();

                    assertThat(runs(menus, saturday)).hasSize(14)
                            .startsWith(saturday.atTime(7, 40)).endsWith(saturday.atTime(20, 40));
                    assertThat(runs(options, friday)).containsExactly(friday.atTime(7, 50));
                    assertThat(runs(options, saturday)).isEmpty();
                });
    }

    private static List<LocalDateTime> runs(CronTask task, LocalDate day) {
        CronExpression cron = CronExpression.parse(task.getExpression());
        return Stream.iterate(cron.next(day.atStartOfDay().minusSeconds(1)), cron::next)
                .takeWhile(time -> time.toLocalDate().equals(day)).toList();
    }

    @EnableScheduling
    static class Scheduling {
    }
}
