package com.example.coffeeorder.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

class ApiCacheControlFilterTest {

    private final ApiCacheControlFilter filter = new ApiCacheControlFilter();

    @Test
    void cachesOnlyApprovedPublicReadRequests() throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/twosome-menus");
        MockHttpServletResponse response = new MockHttpServletResponse();

        filter.doFilter(request, response, mock(FilterChain.class));

        assertThat(response.getHeader("Cache-Control")).contains("max-age=60", "public", "stale-while-revalidate=30");
    }

    @Test
    void preventsSharedCachingOfOrdersAndAuthenticatedRequests() throws Exception {
        MockHttpServletRequest orderRequest = new MockHttpServletRequest("GET", "/api/orders/today");
        MockHttpServletResponse orderResponse = new MockHttpServletResponse();
        filter.doFilter(orderRequest, orderResponse, mock(FilterChain.class));

        MockHttpServletRequest postRequest = new MockHttpServletRequest("POST", "/api/departments");
        MockHttpServletResponse postResponse = new MockHttpServletResponse();
        filter.doFilter(postRequest, postResponse, mock(FilterChain.class));

        assertThat(orderResponse.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(postResponse.getHeader("Cache-Control")).isEqualTo("no-store");
    }

    @Test
    void doesNotCacheFailedPublicReads() throws Exception {
        MockHttpServletResponse failed = new MockHttpServletResponse();
        filter.doFilter(new MockHttpServletRequest("GET", "/api/twosome-menus"), failed,
                (request, response) -> ((HttpServletResponse) response).setStatus(500));
        MockHttpServletResponse thrown = new MockHttpServletResponse();
        assertThatThrownBy(() -> filter.doFilter(new MockHttpServletRequest("GET", "/api/twosome-menus"), thrown,
                (request, response) -> {
                    throw new ServletException("db");
                })).isInstanceOf(ServletException.class);

        assertThat(failed.getHeader("Cache-Control")).isEqualTo("no-store");
        assertThat(thrown.getHeader("Cache-Control")).isEqualTo("no-store");
    }
}
