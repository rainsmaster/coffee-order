package com.example.coffeeorder.controller;

import com.example.coffeeorder.entity.TwosomeMenu;
import com.example.coffeeorder.service.TwosomeMenuService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/api/twosome-menus")
@RequiredArgsConstructor
@CrossOrigin(origins = "http://localhost:3000")
public class TwosomeMenuController {

    private final TwosomeMenuService twosomeMenuService;

    // 전체 메뉴 조회 (중분류별 그룹화, 매장 메뉴 기준)
    @GetMapping
    public ResponseEntity<Map<String, List<TwosomeMenu>>> getAllMenus() {
        List<TwosomeMenu> menus = twosomeMenuService.findAllActive();

        // 중분류(midNm)별로 그룹화. 분류가 빈 메뉴 하나 때문에 목록 전체가 실패하지 않게 한다
        Map<String, List<TwosomeMenu>> groupedMenus = menus.stream()
                .collect(Collectors.groupingBy(menu -> menu.getMidNm() == null || menu.getMidNm().isBlank()
                        ? "기타" : menu.getMidNm()));

        return ResponseEntity.ok(groupedMenus);
    }

    // ID로 조회
    @GetMapping("/{id}")
    public ResponseEntity<TwosomeMenu> getMenuById(@PathVariable Long id) {
        return twosomeMenuService.findById(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    // 메뉴코드로 조회
    @GetMapping("/code/{menuCd}")
    public ResponseEntity<TwosomeMenu> getMenuByCode(
            @PathVariable String menuCd,
            @RequestParam(required = false) String midCd) {
        return (midCd != null && !midCd.isBlank()
                ? twosomeMenuService.findByMenuCdAndMidCd(menuCd, midCd)
                : twosomeMenuService.findByMenuCd(menuCd))
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    // 중분류명으로 조회
    @GetMapping("/category/{midNm}")
    public ResponseEntity<List<TwosomeMenu>> getMenusByCategory(@PathVariable String midNm) {
        List<TwosomeMenu> menus = twosomeMenuService.findByMidNm(midNm);
        return ResponseEntity.ok(menus);
    }
}
