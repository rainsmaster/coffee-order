package com.example.coffeeorder.service;

import com.example.coffeeorder.dto.TwosomeMenuOptionsResponse;
import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.exception.TwosomeStoreException;
import com.example.coffeeorder.repository.TwosomeMenuRepository;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class TwosomeMenuCategoryOptionTest {

    @Mock
    private TwosomeMenuRepository menuRepository;
    @Mock
    private TwosomeStoreIntegrationService integrationService;

    private TwosomeMenuOptionService service;

    @BeforeEach
    void setUp() {
        service = new TwosomeMenuOptionService(menuRepository, integrationService, new ObjectMapper());
    }

    @Test
    void readsOptionCacheForTheRequestedCategory() {
        TwosomeMenu regular = menu("01", "040A", "블랙그라운드");
        TwosomeMenu decaf = menu("17", "040D", "디카페인");
        when(menuRepository.findByMenuCdAndMidCd("10100001", "01")).thenReturn(Optional.of(regular));
        when(menuRepository.findByMenuCdAndMidCd("10100001", "17")).thenReturn(Optional.of(decaf));

        TwosomeMenuOptionsResponse regularOptions = service.getMenuOptions("active", "10100001", "01");
        TwosomeMenuOptionsResponse decafOptions = service.getMenuOptions("active", "10100001", "17");

        assertThat(regularOptions.getGroups().get(0).getOptions().get(0).getOpts()).isEqualTo("040A");
        assertThat(decafOptions.getGroups().get(0).getOptions().get(0).getOpts()).isEqualTo("040D");
        verify(integrationService, never()).fetchMenuDetailHtml(
                org.mockito.ArgumentMatchers.anyString(), org.mockito.ArgumentMatchers.anyString(),
                org.mockito.ArgumentMatchers.anyString());
    }

    @Test
    void savesNoOptionsOnlyForTheMenuPageItself() {
        TwosomeMenu menu = menu("01", "040A", "블랙그라운드");
        menu.setId(3L);
        menu.setOptionData(null);
        when(menuRepository.findByMenuCdAndMidCd("10100001", "01")).thenReturn(Optional.of(menu));
        when(integrationService.fetchMenuDetailHtml("active", "10100001", "01")).thenReturn(
                "<html><body>시스템 점검 중입니다.</body></html>",
                "<html><body><input id='menuCd' value='10100001'></body></html>");

        service.getMenuOptions("active", "10100001", "01");
        verify(menuRepository, never()).updateOptionData(
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyString());

        service.getMenuOptions("active", "10100001", "01");
        verify(menuRepository).updateOptionData(
                org.mockito.ArgumentMatchers.eq(3L), org.mockito.ArgumentMatchers.anyString());
    }

    @Test
    void replacesStoredOptionsOnlyWhenTheStoreChangedThem() throws Exception {
        TwosomeMenu menu = menu("01", "040A", "블랙그라운드");
        menu.setId(3L);
        when(integrationService.fetchMenuDetailHtml("active", "10100001", "01"))
                .thenReturn(optionPage("040A", "블랙그라운드"), optionPage("040B", "아로마노트"));

        assertThat(service.refreshMenuOptions("active", menu)).isFalse();
        verify(menuRepository, never()).updateOptionData(
                org.mockito.ArgumentMatchers.anyLong(), org.mockito.ArgumentMatchers.anyString());

        assertThat(service.refreshMenuOptions("active", menu)).isTrue();
        verify(menuRepository).updateOptionData(3L, menu("01", "040B", "아로마노트").getOptionData()
                .replace("\"parsed\":true", "\"parsed\":true,\"message\":null"));
    }

    @Test
    void keepsStoredOptionsWhenTheLatestPageHasNone() throws Exception {
        TwosomeMenu menu = menu("01", "040A", "블랙그라운드");
        when(integrationService.fetchMenuDetailHtml("active", "10100001", "01")).thenReturn(
                "", "<script>alert('주문가능한 매장이 없습니다');</script>",
                "<html><body>시스템 점검 중입니다.</body></html>",
                "<html><body><input id='menuCd' value='10100001'></body></html>");

        for (String reason : java.util.List.of("응답이 비어 있습니다", "매장이 설정되지 않아", "옵션이 없는 메뉴입니다", "옵션이 없는 메뉴입니다")) {
            assertThatThrownBy(() -> service.refreshMenuOptions("active", menu))
                    .isInstanceOf(TwosomeStoreException.class).hasMessageContaining(reason);
        }
        verify(menuRepository, never()).updateOptionData(
                org.mockito.ArgumentMatchers.any(), org.mockito.ArgumentMatchers.anyString());
    }

    private static String optionPage(String optCd, String optNm) {
        return "<html><body><input type='hidden' id='optList' value='[{OPT_GRP_CD=040, OPT_GRP_NM=원두, OPTS="
                + optCd + ", OPT_NM=" + optNm + ", BASIC_DISPLAY_YN=Y}]'></body></html>";
    }

    private TwosomeMenu menu(String midCd, String optCd, String optNm) {
        TwosomeMenu menu = new TwosomeMenu();
        menu.setMenuCd("10100001");
        menu.setMenuNm("아메리칸노");
        menu.setMidCd(midCd);
        menu.setOptionData("{\"menuCd\":\"10100001\",\"parsed\":true,\"groups\":[{"
                + "\"grpCd\":\"040\",\"grpNm\":\"원두\",\"required\":false,\"options\":[{"
                + "\"opts\":\"" + optCd + "\",\"optNm\":\"" + optNm + "\",\"defaultOpt\":true}]}]}");
        return menu;
    }
}
