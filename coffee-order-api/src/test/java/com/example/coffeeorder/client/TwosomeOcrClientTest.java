package com.example.coffeeorder.client;

import com.example.coffeeorder.exception.TwosomeStoreException;
import org.junit.jupiter.api.Test;

import java.net.ServerSocket;

import static org.assertj.core.api.Assertions.assertThatThrownBy;

class TwosomeOcrClientTest {

    @Test
    void unavailableServiceIsNotTreatedAsUnreadableImage() throws Exception {
        int closedPort;
        try (ServerSocket socket = new ServerSocket(0)) {
            closedPort = socket.getLocalPort();
        }

        assertThatThrownBy(() -> new TwosomeOcrClient("http://127.0.0.1:" + closedPort).recognizeCaptcha(new byte[]{1}))
                .isInstanceOf(TwosomeStoreException.class)
                .hasMessageContaining("응답하지 않습니다")
                .hasMessageNotContaining("HTTP 40"); // 이 문구가 있으면 자동 재로그인이 계정 거부로 보고 멈춘다
    }
}
