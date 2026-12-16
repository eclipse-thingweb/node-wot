/********************************************************************************
 * Copyright (c) 2026 Contributors to the Eclipse Foundation
 *
 * See the NOTICE file(s) distributed with this work for additional
 * information regarding copyright ownership.
 *
 * This program and the accompanying materials are made available under the
 * terms of the Eclipse Public License v. 2.0 which is available at
 * http://www.eclipse.org/legal/epl-2.0, or the W3C Software Notice and
 * Document License (2015-05-13) which is available at
 * https://www.w3.org/Consortium/Legal/2015/copyright-software-and-document.
 *
 * SPDX-License-Identifier: EPL-2.0 OR W3C-20150513
 ********************************************************************************/

import Servient from "@node-wot/core";
import { expect, should } from "chai";
import MqttBrokerServer from "../src/mqtt-broker-server";

// should must be called to augment all variables
should();

const MQTT_CONTEXT_URI = "https://www.w3.org/2019/wot/mqtt#";

function countMqvDefinitions(context: unknown): number {
    const entries: unknown[] = Array.isArray(context) ? context : [context];
    return entries.filter((entry) => typeof entry === "object" && entry !== null && "mqv" in entry).length;
}

describe("MQTT broker server @context", () => {
    let servient: Servient;
    let brokerServer: MqttBrokerServer;
    let WoT: typeof globalThis.WoT;

    const brokerUri = "mqtt://localhost:1891";

    before(async () => {
        servient = new Servient();
        brokerServer = new MqttBrokerServer({ uri: brokerUri, selfHost: true });
        servient.addServer(brokerServer);
        WoT = await servient.start();
    });

    after(async () => {
        await servient.shutdown();
        await brokerServer.stop();
    });

    it("should add the mqv prefix to @context when exposing an event", async () => {
        const thing = await WoT.produce({
            title: "mqtt-context-event-thing",
            events: { anEvent: { data: { type: "string" } } },
        });
        await thing.expose();

        const td = thing.getThingDescription();
        expect(td["@context"]).to.deep.include({ mqv: MQTT_CONTEXT_URI });
        expect(countMqvDefinitions(td["@context"])).to.equal(1);
    });

    it("should not add the mqv prefix twice if it is already defined", async () => {
        const thing = await WoT.produce({
            "@context": [
                "https://www.w3.org/2019/wot/td/v1",
                "https://www.w3.org/2022/wot/td/v1.1",
                { mqv: MQTT_CONTEXT_URI },
            ],
            title: "mqtt-context-predefined-thing",
            events: { eventA: { data: { type: "string" } }, eventB: { data: { type: "string" } } },
        });
        await thing.expose();

        expect(countMqvDefinitions(thing.getThingDescription()["@context"])).to.equal(1);
    });

    it("should only add the mqv prefix once for several events", async () => {
        const thing = await WoT.produce({
            title: "mqtt-context-multi-event-thing",
            events: { eventA: { data: { type: "string" } }, eventB: { data: { type: "string" } } },
        });
        await thing.expose();

        expect(countMqvDefinitions(thing.getThingDescription()["@context"])).to.equal(1);
    });
});
