package com.example.coffeeorder.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Set;

@Component
public class StaticContentCacheFilter extends OncePerRequestFilter {

    private static final Set<String> NO_CACHE_PATHS = Set.of(
            "/", "/index.html", "/service-worker.js", "/offline.html", "/manifest.json"
    );

    private final Path dataPath;

    public StaticContentCacheFilter(@Value("${app.data.path:./data}") String dataPath) {
        this.dataPath = Path.of(dataPath).toAbsolutePath().normalize();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
                                    FilterChain filterChain) throws ServletException, IOException {
        String path = request.getRequestURI();
        if (NO_CACHE_PATHS.contains(path) || isMissingImage(path) || isOutdatedMenuImage(request)) {
            response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
        } else if (path.startsWith("/static/") || path.startsWith("/images/twosome/")) {
            response.setHeader(HttpHeaders.CACHE_CONTROL,
                    CacheControl.maxAge(java.time.Duration.ofDays(365)).cachePublic().immutable().getHeaderValue());
        }
        filterChain.doFilter(request, response);
        if (response.getStatus() >= 400) {
            response.setHeader(HttpHeaders.CACHE_CONTROL, CacheControl.noStore().getHeaderValue());
        }
    }

    /**
     * 메뉴에는 새 사진 이름이 저장됐지만 서버가 아직 새 사진을 받지 못한 동안의 요청.
     * 옛 사진이 새 주소로 1년 저장되면 나중에 새 사진을 받아도 보이지 않는다.
     */
    private boolean isOutdatedMenuImage(HttpServletRequest request) {
        String path = request.getRequestURI();
        if (!path.startsWith("/images/twosome/")) {
            return false;
        }
        String imageVersion = request.getParameter("imageVersion");
        if (imageVersion == null) {
            return false;
        }
        try {
            // TwosomeMenuImageService 가 사진 옆에 받아 온 투썸 경로를 <파일명>.source 로 남긴다
            Path source = dataPath.resolve(path.substring(1).replaceFirst("\\.webp$", "") + ".source");
            return Files.isRegularFile(source) && !Files.readString(source).endsWith("/" + imageVersion);
        } catch (IOException | RuntimeException e) {
            return true;
        }
    }

    private boolean isMissingImage(String requestPath) {
        if (!requestPath.startsWith("/images/")) {
            return false;
        }
        try {
            Path imageRoot = dataPath.resolve("images").normalize();
            Path image = imageRoot.resolve(requestPath.substring("/images/".length())).normalize();
            return !image.startsWith(imageRoot) || !Files.isRegularFile(image) || !Files.isReadable(image);
        } catch (RuntimeException e) {
            return true;
        }
    }
}
