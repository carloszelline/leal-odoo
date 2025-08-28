/** @odoo-module **/

import { PaymentScreen } from "@point_of_sale/app/screens/payment_screen/payment_screen";
import { makeAwaitable } from "@point_of_sale/app/store/make_awaitable_dialog";
import { patch } from "@web/core/utils/patch";
import { useService } from "@web/core/utils/hooks";
import { OTPInputPopup } from "./otp_input_popup";
import { _t } from "@web/core/l10n/translation";
import { isRefund, refundAction, validateToken, validateCustomer, calculateAuthValue, validateIfExistsOTP } from "./payment_utils";
// import { validateToken, validateCustomer, calculateAuthValue, validateIfExistsOTP, renewOtp } from "./payment_utils";
import { onWillStart, useState, onMounted } from "@odoo/owl";


patch(PaymentScreen.prototype, {
    async setup() {
        super.setup();
        this.dialog = useService("dialog");
        this.state = useState({
            redencion_abierta: 0,
            hideLealPayment: false,
            commerceData: null,
            redeemResponse: null,
            data_redencion: null,
            lealRedeemData: localStorage.getItem('leal_redeem_data') ? JSON.parse(localStorage.getItem('leal_redeem_data')) : [],
            hasLealProducts: false,
        });

        // this.payment_methods_from_config = this.removeLealPaymentMethod()

        onWillStart(async () => {
            this.payment_methods_from_config = await this.removeLealPaymentMethod();
        });

        onMounted(() => {
            const payments = document.getElementsByClassName("paymentmethod");
            for (const pay of payments) {
                const name = pay.children[0].children[1].innerText.toLowerCase();
                if (name.includes('leal')) {
                    pay.classList.add('leal-yellow-bg');
                }
            }
        });
    },

    async removeLealPaymentMethod() {
        const allPaymentMethods = this.pos.config.payment_method_ids;
        const result = await this.pos.data.call(
            "leal.user.config",
            "search_read",
            [[["config_key", "=", "redencion_abierta"]], ["config_value_int"], 0, 1]
        );

        this.state.redencion_abierta = result[0].config_value_int || 0;


        const config = result && result[0];
        if (config && config.config_value_int === 0) {
            this.state.hideLealPayment = true;
        }

        // Si hideLealPayment está activo, excluir el método de pago 'Leal'
        if (this.state.hideLealPayment) {
            const filteredMethods = allPaymentMethods.filter(method => {
                const methodName = method.name.toLowerCase();
                return !methodName.includes('leal') && !method.journal?.code?.toLowerCase().includes('leal');
            });
            return filteredMethods;
        }
        return allPaymentMethods;

    },

    // Sobrescribir el método validateOrder para incluir lógica de redención Leal
    async validateOrder(isForceValidate) {
        this.env.services.ui.block();
        const order = this.pos.get_order();
        const orderlines = order.get_orderlines();

        //Lógica para la anulación Leal
        if (isRefund(order)) {
            const response = await refundAction(order, this.env, this.pos);
            if (response) super.validateOrder(isForceValidate);
            return;
        }

        this.state.hasLealProducts = this.state.lealRedeemData && this.state.lealRedeemData.length > 0;

        if (this.state.hasLealProducts) {
            const orderTotal = order.get_total_with_tax();
            if (orderTotal === 0) {
                const allow_zero_invoices = await this.pos.data.call(
                    "leal.api.settings",
                    "search_read",
                    [[["active", "=", "true"]], ["allow_zero_invoices"], 0, 1]
                );
                if (allow_zero_invoices && allow_zero_invoices.length > 0) {
                    if (!allow_zero_invoices[0].allow_zero_invoices) {
                        this.env.services.notification.add(
                            "No se pueden crear facturas en $0 para productos Leal. Configure esta opción en Configuración → Técnico → Leal API settings.",
                            { type: 'danger' }
                        );
                        this.env.services.ui.unblock();
                        return;
                    }
                }
            }

            try {
                const commerce = await this.pos.data.call(
                    "leal.user.data",
                    "search_read",
                    [[['activo', '=', true]], ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'], 0, 1],
                );
                this.state.commerceData = commerce[0] || null;
            } catch (error) {
                this.env.services.notification.add(
                    "No se pudo obtener la información del comercio para la redención Leal",
                    { type: 'warning' }
                );
            }

            for (const product of this.state.lealRedeemData) {
                if (product.redimido) {
                    continue;
                }
                let otp_value = product.otp_value;
                if (this.state.commerceData?.tiene_otp && !otp_value) {
                    this.env.services.notification.add(
                        "Código OTP requerido para completar la redención Leal",
                        { type: 'warning' }
                    );
                    this.env.services.ui.unblock();
                    return;
                }
                let data_redencion = null;

                //Validación si el comercio tiene OTP activo
                if (product.codigo_premio === 'DISC_LEAL') {
                    data_redencion = {
                        "id_comercio": this.state.commerceData.id_comercio,
                        "id_externo": String(this.pos.config.id),
                        "uid": product.uid_customer,
                        "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                        "valor": product.id_premio,
                    };
                    if (this.state.commerceData?.tiene_otp) {
                        data_redencion.OTP = otp_value;
                    }
                }
                else {
                    data_redencion = {
                        "id_comercio": this.state.commerceData.id_comercio,
                        "id_externo": String(this.pos.config.id),
                        "uid": product.uid_customer,
                        "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                        "id_premio": product.id_premio,
                    };
                    if (this.state.commerceData?.tiene_otp) {
                        data_redencion.OTP = otp_value;
                    }
                }
                try {
                    const redeemResponse = await this.pos.data.call(
                        "leal.api.settings",
                        "redeem_points",
                        [data_redencion],
                    );
                    this.state.redeemResponse = redeemResponse;
                } catch (error) {
                    this.state.redeemResponse = {
                        code: 999,
                        message: "Error al comunicarse con el servidor de redención: " + (error.message || error)
                    };

                    this.env.services.notification.add(
                        "Error al comunicarse con el servidor de redención",
                        { type: 'danger' }
                    );
                }

                try {
                    const orderline = orderlines.find(ol => ol.id === product.odoo_id);
                    console.log("product", orderline);
                    console.log("orderline", orderline);
                    await this.pos.data.call(
                        "leal.redeem.response",
                        "create_from_response",
                        [this.state.redeemResponse, {
                            uid_customer: product.uid_customer,
                            id_premio: product.id_premio,
                            codigo_premio: product.codigo_premio,
                            valor_redencion: orderline?.get_price_with_tax() || 0,
                            id_comercio: this.state.commerceData.id_comercio,
                            id_sucursal: this.state.commerceData.id_sucursal,
                            odoo_ticket_code: order.ticket_code,
                            odoo_product_id: product.codigo_premio === 'DISC_LEAL' ? null : orderline.product_id.id,
                            no_factura: order.name
                        }],
                    );
                } catch (error) {
                    console.error("Error al guardar respuesta de redención:", error);
                }

                if (this.state.redeemResponse.code === 109) {
                    this.state.askForOtpData = {
                        id_comercio: product.id_comercio,
                        id_externo: String(this.pos.config.id),
                        uid_cms: this.state.commerceData.uid_cms,
                        uid: product.uid_customer
                    };
                    if (product.codigo_premio !== 'DISC_LEAL') {
                        this.state.askForOtpData.id_premio = product.id_premio;
                        this.state.askForOtpData.codigo_premio = product.codigo_premio;
                    }
                    const otpResult = await this.pos.data.call(
                        "leal.api.settings",
                        "send_otp_to_customer",
                        [this.state.askForOtpData],
                        {}
                    );
                    if (parseInt(otpResult.code) !== 100) {
                        this.env.services.ui.unblock();
                        this.env.services.notification.add(
                            'Error al enviar OTP al cliente, inténtelo de nuevo',
                            { type: 'danger' }
                        );
                        return;
                    }
                    this.env.services.ui.unblock();
                    const responseOtp = await makeAwaitable(this.dialog, OTPInputPopup, {
                        title: _t("Código OTP inválido"),
                        body: _t("El código OTP ingresado no es válido. Por favor, ingréselo nuevamente."),
                        confirmText: _t("Validar"),
                        resendText: _t("Reenviar"),
                        cancelText: _t("Cancelar")
                    });
                    if (!responseOtp || responseOtp === undefined || responseOtp === "") {
                        this.env.services.notification.add(
                            "Código OTP requerido para completar la redención Leal",
                            { type: 'warning' }
                        );
                        this.env.services.ui.unblock();
                        return;
                    }
                    else if (responseOtp && responseOtp.length === 4) {

                        otp_value = responseOtp;
                        product.otp_value = otp_value;
                        product.redimido = false;
                        this.state.lealRedeemData = this.state.lealRedeemData.filter(p => {
                            if (p.codigo_premio === 'DISC_LEAL') {
                                p.otp_value = otp_value;
                                p.redimido = false;

                                return p;
                            }
                            else if (p.odoo_id === product.odoo_id.id && p.odoo_order_uuid === product.odoo_order_uuid) {
                                p.otp_value = otp_value;
                                p.redimido = false;
                            }
                            return p;
                        });
                        localStorage.setItem('leal_redeem_data', JSON.stringify(this.state.lealRedeemData));
                        setTimeout(() => {
                            this.validateOrder(isForceValidate);
                        }, 500);
                        return;
                    }
                    else {
                        this.env.services.notification.add(
                            "Código OTP requerido para completar la redención Leal",
                            { type: 'warning' }
                        );
                        this.env.services.ui.unblock();
                        return;
                    }
                }
                if (this.state.redeemResponse.code !== 100) {
                    this.env.services.notification.add(
                        `No fue posible redimir los puntos: ${this.state.redeemResponse.message || 'Error desconocido'}`,
                        { type: 'danger' }
                    );
                    this.env.services.ui.unblock();
                    return;
                }
                product.redimido = true;
                this.state.lealRedeemData = this.state.lealRedeemData.filter(p => {
                    if (p.odoo_id === product.odoo_id && p.odoo_order_uuid === product.odoo_order_uuid) {
                        p.redimido = true;
                    }
                    return p;
                });
                localStorage.setItem('leal_redeem_data', JSON.stringify(this.state.lealRedeemData));
                this.env.services.notification.add(
                    "Puntos Leal redimidos exitosamente",
                    { type: 'success' }
                );
            }
        }

        //TODO: Lógica para redencion abierta (Método de pago Leal)

        this.env.services.ui.unblock();
        localStorage.removeItem("leal_redeem_data");
        return super.validateOrder(isForceValidate);



        // Si hay productos de Leal, validar configuración de facturas en $0
        if (hasLealProducts) {
            const orderTotal = order.get_total_with_tax();

            if (orderTotal === 0) {
                try {
                    const lealConfig = await this.rpc("/web/dataset/call_kw", {
                        model: "leal.api.settings",
                        method: "search_read",
                        args: [[['active', '=', true]]],
                        kwargs: {
                            fields: ['allow_zero_invoices'],
                            limit: 1
                        }
                    });

                    if (lealConfig && lealConfig.length > 0) {
                        if (!lealConfig[0].allow_zero_invoices) {
                            this.env.services.notification.add(
                                "No se pueden crear facturas en $0 para productos Leal. Configure esta opción en Configuración → Técnico → Leal API settings.",
                                { type: 'danger' }
                            );
                            return;
                        }
                    } else {
                        this.env.services.notification.add(
                            "No se encontró configuración de Leal. No se puede procesar la orden.",
                            { type: 'danger' }
                        );
                        return;
                    }
                } catch (error) {
                    this.env.services.notification.add(
                        "Error al verificar configuración de Leal. No se puede procesar la orden.",
                        { type: 'danger' }
                    );
                    return;
                }
            }
            let commerceData = null;
            try {
                const commerce = await this.rpc("/web/dataset/call_kw", {
                    model: "leal.user.data",
                    method: "search_read",
                    args: [[['activo', '=', true]]],
                    kwargs: {
                        fields: ['uid_cms', 'id_comercio', 'nombre_comercio', 'id_sucursal', 'tiene_otp'],
                        limit: 1
                    }
                });
                commerceData = commerce[0] || null;
            } catch (error) {
                this.env.services.notification.add(
                    "No se pudo obtener la información del comercio para la redención Leal",
                    { type: 'warning' }
                );
            }
            // if (commerceData?.tiene_otp) {
            for (const orderline of orderlines) {
                if (orderline.get_leal_redeem_data()) {
                    const product = orderline.get_leal_redeem_data();
                    if (product.redimido) {
                        continue;
                    }
                    let otp_value = product.otp_value;
                    let redeemResponse = null;
                    if (commerceData?.tiene_otp && !otp_value) {
                        this.env.services.notification.add(
                            "Código OTP requerido para completar la redención Leal",
                            { type: 'warning' }
                        );
                        return;
                    }
                    let data_redencion = null;

                    //Validación si el comercio tiene OTP activo
                    if (product.codigo_premio === 'DISC_LEAL') {
                        data_redencion = {
                            "id_comercio": commerceData.id_comercio,
                            "id_externo": String(this.pos.config.id),
                            "uid": product.uid_customer,
                            "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                            "valor": product.id_premio,
                        };
                        if (commerceData?.tiene_otp) {
                            data_redencion.OTP = otp_value;
                        }
                    }
                    else {
                        data_redencion = {
                            "id_comercio": commerceData.id_comercio,
                            "id_externo": String(this.pos.config.id),
                            "uid": product.uid_customer,
                            "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                            "id_premio": product.id_premio,
                        };
                        if (commerceData?.tiene_otp) {
                            data_redencion.OTP = otp_value;
                        }
                    }
                    try {
                        redeemResponse = await this.rpc("/web/dataset/call_kw", {
                            model: "leal.api.settings",
                            method: "redeem_points",
                            args: [data_redencion],
                            kwargs: {}
                        });
                    } catch (error) {
                        redeemResponse = {
                            code: 999,
                            message: "Error al comunicarse con el servidor de redención: " + (error.message || error)
                        };

                        this.env.services.notification.add(
                            "Error al comunicarse con el servidor de redención",
                            { type: 'danger' }
                        );
                    }

                    try {
                        await this.rpc("/web/dataset/call_kw", {
                            model: "leal.redeem.response",
                            method: "create_from_response",
                            args: [redeemResponse, {
                                uid_customer: product.uid_customer,
                                id_premio: product.id_premio,
                                codigo_premio: product.codigo_premio,
                                valor_redencion: orderline.get_price_with_tax(),
                                id_comercio: commerceData.id_comercio,
                                id_sucursal: commerceData.id_sucursal,
                                odoo_ticket_code: order.ticket_code,
                                odoo_product_id: orderline.product.id,
                                no_factura: order.name
                            }],
                            kwargs: {}
                        });
                    } catch (saveError) {
                        console.error("Error al guardar respuesta de redención:", saveError);
                    }

                    if (redeemResponse.code === 109) {
                        const { confirmed, payload } = await this.env.services.dialog.add(OTPInputPopup, {
                            title: _t("Código OTP inválido"),
                            body: _t("El código OTP ingresado no es válido. Por favor, ingréselo nuevamente."),
                            confirmText: _t("Validar"),
                            resendText: _t("Reenviar"),
                            cancelText: _t("Cancelar")
                        });
                        if (!confirmed || !payload?.inputValue) {
                            this.env.services.notification.add(
                                "Código OTP requerido para completar la redención Leal",
                                { type: 'warning' }
                            );
                            return;
                        }
                        otp_value = payload.inputValue;
                        product.otp_value = otp_value;
                        product.redimido = false;
                        orderline.set_leal_redeem_data(product);
                        this.validateOrder(isForceValidate);
                    }
                    if (redeemResponse.code !== 100) {
                        this.env.services.notification.add(
                            `No fue posible redimir los puntos: ${redeemResponse.message || 'Error desconocido'}`,
                            { type: 'danger' }
                        );
                        return;
                    }
                    product.redimido = true;
                    orderline.set_leal_redeem_data(product);
                    console.log("Redención exitosa:", redeemResponse);
                    this.env.services.notification.add(
                        "Puntos redimidos exitosamente",
                        { type: 'success' }
                    );
                }
            }
            // }
            localStorage.removeItem("_leal_redeem_data");
        }

        const hasLealPayment = order.get_paymentlines().some(line => line.get_leal_redeem_data());
        if (hasLealPayment) {
            const paymentLines = order.get_paymentlines();
            for (const paymentLine of paymentLines) {
                if (paymentLine.get_leal_redeem_data()) {
                    const lealData = paymentLine.get_leal_redeem_data();
                    if (lealData.redimido) {
                        continue;
                    }
                    const montoRedimir = lealData.id_premio || 0;
                    if (montoRedimir <= 0) {
                        this.env.services.notification.add(
                            "Debe ingresar un monto válido para redimir puntos Leal",
                            { type: 'warning' }
                        );
                        return;
                    }

                    const data_redencion = {
                        "id_comercio": lealData.id_comercio,
                        "id_externo": String(this.pos.config.id),
                        "uid": lealData.uid_customer,
                        "factura": `${order.name}_${Date.now()}` || "POS-" + Date.now(),
                        "valor": lealData.id_premio
                    };
                    console.log("lealData", lealData);
                    if (lealData.otp_value != null) {
                        data_redencion.OTP = lealData.otp_value;
                    }

                    let redeeemFlag = false;
                    while (!redeeemFlag) {
                        console.log("Datos de redención:", data_redencion);
                        const redeemResponse = await this.rpc("/web/dataset/call_kw", {
                            model: "leal.api.settings",
                            method: "redeem_points",
                            args: [data_redencion],
                            kwargs: {}
                        });
                        console.log("Respuesta de redención:", redeemResponse);
                        if (redeemResponse.code !== 100) {
                            const newData = await renewOtp(this.env, data_redencion)
                            data_redencion.OTP = newData.OTP;
                        }
                        else {
                            redeeemFlag = true;
                            lealData.redimido = true;
                            paymentLine.set_leal_redeem_data(lealData);
                            this.env.services.notification.add(
                                "Puntos redimidos exitosamente",
                                { type: 'success' }
                            );

                            try {
                                await this.rpc("/web/dataset/call_kw", {
                                    model: "leal.redeem.response",
                                    method: "create_from_response",
                                    args: [redeemResponse, {
                                        uid_customer: lealData.uid_customer,
                                        id_premio: lealData.id_premio,
                                        codigo_premio: lealData.codigo_premio || '',
                                        valor_redencion: lealData.id_premio,
                                        id_comercio: lealData.id_comercio,
                                        id_sucursal: lealData.id_sucursal,
                                        odoo_ticket_code: order.ticket_code,
                                        odoo_product_id: null,
                                        no_factura: order.name
                                    }],
                                    kwargs: {}
                                });
                            } catch (saveError) {
                                console.error("Error al guardar respuesta de redención:", saveError);
                            }
                        }
                    }
                }
            }
        }

        return super.validateOrder(isForceValidate);
    },

    // Método para agregar una nueva línea de pago leal
    // Validar si el comercio permite redención abierta
    // Si no, mostrar mensaje de error y no agregar la línea de pago
    async addNewPaymentLine(paymentMethod) {
        this.env.services.ui.block();
        const order = this.pos.get_order();
        // Si es un reembolso, permitir agregar la línea de pago sin las validaciones de Leal.
        if (isRefund(order)) {
            super.addNewPaymentLine(paymentMethod);
            this.env.services.ui.unblock();
            return;
        }
        if (paymentMethod.name.toLowerCase() === 'leal' || paymentMethod.code === 'leal') {
            try {
                if (this.state.redencion_abierta === 0) {
                    this.env.services.notification.add(
                        "No está permitido usar el método de pago Leal en este comercio.",
                        { type: 'danger' }
                    );
                    this.env.services.ui.unblock();
                    return;
                }

                const token = await validateToken(this.pos, this.env);
                if (!token) {
                    this.env.services.ui.unblock();
                    return;
                }
                const customer = await validateCustomer(this.pos, this.dialog, this.env);
                if (!customer) {
                    this.env.services.ui.unblock();
                    return;
                }
                const amountToRedeem = await calculateAuthValue(this.env, this.pos, customer);
                if (amountToRedeem === undefined || amountToRedeem <= 0) {
                    return;
                }

                await validateIfExistsOTP(this.env, this.pos, this.dialog, customer, amountToRedeem, paymentMethod);


            } catch (error) {
                this.env.services.ui.unblock();
                console.error("Error en el flujo de pago Leal:", error);
                this.env.services.notification.add(
                    "Ocurrió un error al procesar el pago con Leal.",
                    { type: 'danger' }
                );
            }
            this.env.services.ui.unblock();
            this.state.lealRedeemData = localStorage.getItem('leal_redeem_data') ? JSON.parse(localStorage.getItem('leal_redeem_data')) : [];
            return;
        }
        this.env.services.ui.unblock();

        super.addNewPaymentLine(paymentMethod);
    }
});
