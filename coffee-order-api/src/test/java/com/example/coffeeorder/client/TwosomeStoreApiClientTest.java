package com.example.coffeeorder.client;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpResponse;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TwosomeStoreApiClientTest {

    @Test
    void cartDeletionWithoutAResultCodeIsNotTreatedAsDeleted() throws Exception {
        TwosomeStoreSessionContext context = mock(TwosomeStoreSessionContext.class);
        HttpClient httpClient = mock(HttpClient.class);
        HttpResponse<?> response = mock(HttpResponse.class);
        when(context.getHttpClient()).thenReturn(httpClient);
        doReturn(response).when(httpClient).send(any(), any());
        when(response.statusCode()).thenReturn(200);
        when(response.uri()).thenReturn(URI.create("https://mo.twosome.co.kr/od/deleteMenuCartAjax.json"));
        doReturn("{\"resultCd\":\"00\"}", "{\"rst\":\"S\"}", "{\"resultCd\":\"99\"}", "{}").when(response).body();
        TwosomeStoreApiClient client = new TwosomeStoreApiClient(new ObjectMapper());

        assertThat(client.deleteCartItem(context, "cart", "1")).isTrue();
        assertThat(client.deleteCartItem(context, "cart", "1")).isTrue();
        assertThat(client.deleteCartItem(context, "cart", "1")).isFalse();
        assertThat(client.deleteCartItem(context, "cart", "1")).isFalse();
    }
}
