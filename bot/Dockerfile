FROM maven:3.9-eclipse-temurin-21 AS build
WORKDIR /app
COPY pom.xml .
COPY src ./src
RUN mvn -B package && cp target/*.jar /app/bot.jar

FROM eclipse-temurin:21-jre
WORKDIR /app
COPY --from=build /app/bot.jar .
USER 10001
EXPOSE 10000
ENTRYPOINT ["sh","-c","exec java -XX:MaxRAMPercentage=60 -Dserver.address=0.0.0.0 -Dserver.port=${PORT:-10000} -Dwhatsapp.phone-number-id=${WHATSAPP_PHONE_NUMBER_ID:?missing_phone_id} -jar bot.jar"]
