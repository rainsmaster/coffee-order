package com.example.coffeeorder.config;

import jakarta.servlet.FilterChain;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;

class StaticContentCacheFilterTest {

    @TempDir
    private Path dataPath;
    private StaticContentCacheFilter filter;

    @BeforeEach
    void setUp() {
        filter = new StaticContentCacheFilter(dataPath.toString());
    }

    @Test
    void cachesVersionedAssetsForOneYear() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/static/js/main.1234.js");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, mock(FilterChain.class));

        assertThat(response.getHeader("Cache-Control"))
                .contains("max-age=31536000", "public", "immutable");
    }

    @Test
    void cachesExistingImagesForOneYear() throws Exception {
        Path image = dataPath.resolve("images/twosome/existing.png.webp");
        Files.createDirectories(image.getParent());
        Files.write(image, new byte[]{1, 2});
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/images/twosome/existing.png.webp");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, mock(FilterChain.class));

        assertThat(response.getHeader("Cache-Control"))
                .contains("max-age=31536000", "public", "immutable");
    }

    @Test
    void doesNotCacheOldImageUnderNewVersionUntilItIsDownloaded() throws Exception {
        Path image = dataPath.resolve("images/twosome/10100002.jpg.webp");
        Files.createDirectories(image.getParent());
        Files.write(image, new byte[]{1, 2});
        Path source = dataPath.resolve("images/twosome/10100002.jpg.source");
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/images/twosome/10100002.jpg.webp");
        request.setParameter("imageVersion", "10100002_new.jpg");

        Files.writeString(source, "/menu_image/10100002_old.jpg");
        MockHttpServletResponse beforeDownload = new MockHttpServletResponse();
        filter.doFilter(request, beforeDownload, mock(FilterChain.class));

        Files.writeString(source, "/menu_image/10100002_new.jpg");
        MockHttpServletResponse afterDownload = new MockHttpServletResponse();
        filter.doFilter(request, afterDownload, mock(FilterChain.class));

        assertThat(beforeDownload.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(afterDownload.getHeader("Cache-Control")).contains("max-age=31536000", "immutable");
    }

    @Test
    void doesNotCacheMissingImages() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/images/twosome/missing.png.webp");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, (servletRequest, servletResponse) -> {
            ((jakarta.servlet.http.HttpServletResponse) servletResponse).setStatus(404);
            servletResponse.getOutputStream().write("missing".getBytes());
            servletResponse.flushBuffer();
        });

        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(response.getContentAsString()).isEqualTo("missing");
    }

    @Test
    void keepsHtmlAndServiceWorkerUncached() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/service-worker.js");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, mock(FilterChain.class));

        assertThat(response.getHeader("Cache-Control")).isEqualTo("no-store");
    }
}
